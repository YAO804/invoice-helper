package api

import (
	"net/http"
	"time"

	"invoice-helper/desktop/internal/auth"
	"invoice-helper/desktop/internal/buyer"
	"invoice-helper/desktop/internal/config"
	"invoice-helper/desktop/internal/files"
	"invoice-helper/desktop/internal/ledger"
	"invoice-helper/desktop/internal/ocr"
	"invoice-helper/desktop/internal/registry"
)

// NewServer 组装真实运行所需的服务，并把 files.Store 交回给调用方，
// 以便 main 启动接收文件保留期清理（清理是后台任务，不该藏在构造函数里）。
// 返回的 close 用来停掉后台识别 worker 与本地 OCR 旁路进程。
func NewServer(cfg config.Config) (http.Handler, *files.Store, func(), error) {
	store, err := files.New(cfg.DataDir)
	if err != nil {
		return nil, nil, nil, err
	}

	invoiceLedger, err := ledger.New(cfg.DataDir)
	if err != nil {
		return nil, nil, nil, err
	}
	invoiceLedger.SetBackupPolicy(ledger.DefaultBackupPolicy(cfg.BackupKeepDays))

	deviceRegistry, err := registry.New(cfg.DataDir)
	if err != nil {
		return nil, nil, nil, err
	}

	pinStore, err := auth.New(cfg.DataDir, cfg.PIN)
	if err != nil {
		return nil, nil, nil, err
	}

	buyerStore, err := buyer.New(cfg.DataDir)
	if err != nil {
		return nil, nil, nil, err
	}
	// 基准注入台账，列表与导出都靠它实时算「抬头不符」
	invoiceLedger.SetBuyerProfile(buyerStore.Get())

	ocrService := ocr.NewService(ocr.DefaultEngine(), buyerStore.Get)

	return NewHandler(cfg.Addr, store, invoiceLedger, deviceRegistry, pinStore, buyerStore, ocrService), store, ocrService.Close, nil
}

func NewHandler(addr string, store *files.Store, invoiceLedger *ledger.Store, deviceRegistry *registry.Registry, pinStore *auth.Store, buyerStore *buyer.Store, ocrService *ocr.Service) http.Handler {
	d := &deps{
		store:      store,
		ledger:     invoiceLedger,
		registry:   deviceRegistry,
		addr:       addr,
		startedAt:  time.Now(),
		auth:       pinStore,
		challenges: auth.NewChallenges(),
		buyer:      buyerStore,
		ocr:        ocrService,
	}

	mux := http.NewServeMux()
	// 登录相关接口：必须在鉴权之外，否则未登录的网页拿不到挑战码和二维码。
	mux.HandleFunc("GET /api/auth/challenge", d.authChallenge)
	mux.HandleFunc("GET /api/auth/qr.png", d.authQR)
	mux.HandleFunc("POST /api/auth/confirm", d.authConfirm)
	mux.HandleFunc("GET /api/auth/session", d.authSession)
	mux.HandleFunc("POST /api/auth/logout", d.authLogout)
	mux.HandleFunc("POST /api/auth/pin", d.authChangePIN)

	mux.HandleFunc("GET /api/health", d.health)
	mux.HandleFunc("GET /api/status", d.status)
	mux.HandleFunc("GET /api/connect-qr.png", d.connectQR)
	mux.HandleFunc("POST /api/devices/heartbeat", d.heartbeat)
	mux.HandleFunc("POST /api/files/upload", d.uploadFile)
	mux.HandleFunc("POST /api/files/outgoing", d.putOutgoing)
	mux.HandleFunc("GET /api/files", d.listFiles)
	mux.HandleFunc("GET /api/buyer", d.getBuyer)
	mux.HandleFunc("PUT /api/buyer", d.saveBuyer)
	mux.HandleFunc("POST /api/ocr/invoice", d.uploadOCRPhoto)
	mux.HandleFunc("GET /api/ocr/jobs", d.listOCRJobs)
	mux.HandleFunc("GET /api/invoices", d.listInvoices)
	mux.HandleFunc("POST /api/invoices", d.receiveInvoices)
	mux.HandleFunc("POST /api/invoices/manual", d.createInvoice)
	mux.HandleFunc("GET /api/invoices/number-warning", d.numberWarning)
	mux.HandleFunc("POST /api/invoices/check", d.checkInvoices)
	mux.HandleFunc("POST /api/invoices/purge", d.purgeInvoices)
	mux.HandleFunc("PUT /api/invoices/{id}", d.updateInvoice)
	mux.HandleFunc("POST /api/invoices/import", d.importInvoices)
	mux.HandleFunc("GET /api/invoices/export", d.exportInvoices)
	mux.HandleFunc("DELETE /api/invoices", d.deleteInvoices)
	mux.HandleFunc("DELETE /api/incoming/{id}", d.deleteIncoming)
	mux.HandleFunc("DELETE /api/incoming", d.deleteIncomingBatch)
	mux.HandleFunc("POST /api/incoming/purge", d.purgeIncoming)
	mux.HandleFunc("DELETE /api/outgoing/{name}", d.deleteOutgoing)
	mux.HandleFunc("DELETE /api/outgoing", d.deleteOutgoingBatch)
	mux.HandleFunc("POST /api/outgoing/purge", d.purgeOutgoing)
	mux.HandleFunc("GET /api/incoming/{id}/download", d.downloadIncoming)
	mux.HandleFunc("GET /api/incoming/{id}/view", d.viewIncoming)
	mux.HandleFunc("GET /api/outgoing/{name}/download", d.downloadOutgoing)
	mux.Handle("/", staticFiles())

	return withAuth(d, mux)
}
