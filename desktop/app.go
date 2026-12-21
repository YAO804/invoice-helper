package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"net/http"
	"time"

	"invoice-helper/desktop/internal/api"
	"invoice-helper/desktop/internal/config"
	"invoice-helper/desktop/internal/discovery"
	"invoice-helper/desktop/internal/files"
)

// retentionInterval 是后台清理的检查间隔。保留期以天为单位，6 小时足够及时。
const retentionInterval = 6 * time.Hour

// app 是一次运行期的全部家当：监听器、HTTP 服务、mDNS 广播、文件清理。
//
// 从 main 里拆出来是因为托盘形态下启动和退出都成了可撤销的动作：
// 端口被占要让用户看见原因（而不是窗口一闪而过），退出要让正在写的台账收尾
// （而不是被安装程序 taskkill 切断）。
type app struct {
	cfg      config.Config
	handler  http.Handler
	store    *files.Store
	closeOCR func()
	server   *http.Server
	listener net.Listener
	mdns     interface{ Shutdown() }
}

func newApp(cfg config.Config) (*app, error) {
	handler, store, closeOCR, err := api.NewServer(cfg)
	if err != nil {
		return nil, err
	}
	return &app{cfg: cfg, handler: handler, store: store, closeOCR: closeOCR}, nil
}

// start 先抢端口再起后台任务：端口被占是最常见的启动失败，
// 必须能在托盘图标出现之前同步报出来，否则用户只看到"图标闪一下就没了"。
func (a *app) start() error {
	listener, err := net.Listen("tcp", a.cfg.Addr)
	if err != nil {
		return fmt.Errorf("端口 %s 已被别的程序占用：%w\n\n可以在启动参数里换一个，例如 -addr :8766", a.cfg.Addr, err)
	}
	a.listener = listener

	a.server = &http.Server{
		Handler:           a.handler,
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		if err := a.server.Serve(listener); err != nil && err != http.ErrServerClosed {
			log.Printf("HTTP 服务异常退出: %v", err)
		}
	}()

	log.Printf("桌面端已启动: %s", a.consoleURL())
	for _, url := range api.LANURLsFromAddr(a.cfg.Addr) {
		log.Printf("手机访问: %s", url)
	}
	log.Printf("数据目录: %s", a.cfg.DataDir)

	startRetention(a.store, a.cfg.KeepDays)
	a.startDiscovery()
	return nil
}

func (a *app) startDiscovery() {
	server, err := discovery.Start(a.cfg.Addr)
	if err != nil {
		log.Printf("局域网自动发现不可用: %v", err)
		return
	}
	a.mdns = server
	log.Printf("局域网自动发现已开启: %s", discovery.Instance)
}

// shutdown 先停广播再停 HTTP，给正在写的请求留出收尾时间。
// 不做这一步直接退出，锁文件和台账都可能停在半截。
func (a *app) shutdown() {
	if a.mdns != nil {
		a.mdns.Shutdown()
	}
	if a.server == nil {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := a.server.Shutdown(ctx); err != nil {
		log.Printf("关闭 HTTP 服务超时: %v", err)
	}
	// HTTP 停完再停 OCR：还在识别的任务先收尾，避免孤儿进程拖着模型不放
	if a.closeOCR != nil {
		a.closeOCR()
	}
}

// consoleURL 是本机回环地址，托盘里的"打开界面"和第二次启动都走它。
// 不用局域网 IP：那台机器自己也可能没走同一张网卡。
func (a *app) consoleURL() string {
	return consoleURL(a.cfg.Addr)
}

// phoneURL 是告诉用户「手机该连哪个地址」的那一个，取分数最高的局域网地址。
func (a *app) phoneURL() string {
	urls := api.LANURLsFromAddr(a.cfg.Addr)
	if len(urls) == 0 {
		return ""
	}
	return urls[0]
}

func consoleURL(addr string) string {
	port := "8765"
	if _, text, err := net.SplitHostPort(addr); err == nil && text != "" {
		port = text
	}
	return "http://127.0.0.1:" + port
}

// startRetention 启动文件保留期清理：启动时先跑一次，之后定期检查。
//
// 两个目录都清：incoming 是小程序传上来的副本，outgoing 是给小程序取走的副本，
// 两边的源文件都还在各自原处，所以这里的删除不会让用户失去唯一一份。
// keepDays <= 0 表示关闭自动清理，文件只能由用户在页面上手动删。
func startRetention(store *files.Store, keepDays int) {
	if keepDays <= 0 {
		log.Printf("文件自动清理已关闭")
		return
	}

	purge := func() {
		removedIncoming, err := store.PurgeOlderThan(keepDays)
		if err != nil {
			log.Printf("清理超期接收文件失败: %v", err)
		} else if removedIncoming > 0 {
			log.Printf("已清理 %d 个超过 %d 天的接收文件", removedIncoming, keepDays)
		}

		removedOutgoing, err := store.PurgeOutgoingOlderThan(keepDays)
		if err != nil {
			log.Printf("清理超期待取文件失败: %v", err)
		} else if removedOutgoing > 0 {
			log.Printf("已清理 %d 个超过 %d 天的待取文件", removedOutgoing, keepDays)
		}
	}

	purge()
	log.Printf("接收与待取文件均保留 %d 天，每 %v 检查一次", keepDays, retentionInterval)

	go func() {
		ticker := time.NewTicker(retentionInterval)
		defer ticker.Stop()
		for range ticker.C {
			purge()
		}
	}()
}
