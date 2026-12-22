package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"invoice-helper/desktop/internal/auth"
	"invoice-helper/desktop/internal/buyer"
	"invoice-helper/desktop/internal/files"
	"invoice-helper/desktop/internal/ledger"
	"invoice-helper/desktop/internal/ocr"
	"invoice-helper/desktop/internal/registry"
)

// stubOCREngine 是接口测试用的假 OCR 引擎：不依赖本地模型，返回预设文字行。
type stubOCREngine struct {
	lines []ocr.Line
	err   error
}

func (s *stubOCREngine) Recognize(ctx context.Context, imagePath string) ([]ocr.Line, error) {
	return s.lines, s.err
}

func (s *stubOCREngine) Close() error { return nil }

// testPIN 是所有测试共用的 PIN。request() 自动带上，老测试无需关心鉴权。
const testPIN = "123456"

func newTestHandler(t *testing.T) (http.Handler, *files.Store) {
	t.Helper()
	return buildHandler(t, t.TempDir())
}

// newTestHandlerRoot 额外把数据目录给出来，方便测试直接往 registry.json 里塞历史设备。
func newTestHandlerRoot(t *testing.T) (http.Handler, string) {
	t.Helper()

	root := t.TempDir()
	handler, _ := buildHandler(t, root)
	return handler, root
}

func buildHandler(t *testing.T, root string) (http.Handler, *files.Store) {
	t.Helper()
	return buildHandlerWithOCR(t, root, &stubOCREngine{})
}

func buildHandlerWithOCR(t *testing.T, root string, engine ocr.Engine) (http.Handler, *files.Store) {
	t.Helper()

	store, err := files.New(root)
	if err != nil {
		t.Fatal(err)
	}
	invoiceLedger, err := ledger.New(root)
	if err != nil {
		t.Fatal(err)
	}
	deviceRegistry, err := registry.New(root)
	if err != nil {
		t.Fatal(err)
	}
	pinStore, err := auth.New(root, testPIN)
	if err != nil {
		t.Fatal(err)
	}
	buyerStore, err := buyer.New(root)
	if err != nil {
		t.Fatal(err)
	}
	ocrService := ocr.NewService(engine, buyerStore.Get)
	t.Cleanup(ocrService.Close)
	return NewHandler(":8765", store, invoiceLedger, deviceRegistry, pinStore, buyerStore, ocrService), store
}

func request(t *testing.T, handler http.Handler, method string, path string, body io.Reader, contentType string) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(method, path, body)
	req.Header.Set("X-PIN", testPIN)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func uploadBody(t *testing.T, name string, content string) (io.Reader, string) {
	t.Helper()

	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	part, err := writer.CreateFormFile("file", name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.WriteString(part, content); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return &buf, writer.FormDataContentType()
}

func decodeJSON(t *testing.T, rec *httptest.ResponseRecorder, target any) {
	t.Helper()

	if err := json.NewDecoder(rec.Body).Decode(target); err != nil {
		t.Fatal(err)
	}
}

func TestHealth(t *testing.T) {
	handler, _ := newTestHandler(t)

	rec := request(t, handler, http.MethodGet, "/api/health", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("状态码错误: %d", rec.Code)
	}

	var data map[string]any
	decodeJSON(t, rec, &data)
	if data["ok"] != true {
		t.Fatalf("health 返回错误: %+v", data)
	}
}

func TestUploadAndList(t *testing.T) {
	handler, store := newTestHandler(t)
	body, contentType := uploadBody(t, "test.xml", "<xml/>")

	rec := request(t, handler, http.MethodPost, "/api/files/upload", body, contentType)
	if rec.Code != http.StatusCreated {
		t.Fatalf("上传状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}

	var record files.Record
	decodeJSON(t, rec, &record)
	if record.Name != "test.xml" || record.Duplicate {
		t.Fatalf("上传记录错误: %+v", record)
	}

	if _, err := os.ReadFile(store.IncomingRecordPath(record)); err != nil {
		t.Fatal(err)
	}

	listRec := request(t, handler, http.MethodGet, "/api/files", nil, "")
	if listRec.Code != http.StatusOK {
		t.Fatalf("列表状态码错误: %d", listRec.Code)
	}

	var list fileListResponse
	decodeJSON(t, listRec, &list)
	if len(list.Incoming) != 1 {
		t.Fatalf("上传列表数量错误: %+v", list.Incoming)
	}
}

// uploadEventCount 数「最近事件」里类型为 upload 的条数。
func uploadEventCount(t *testing.T, handler http.Handler) int {
	t.Helper()
	rec := request(t, handler, http.MethodGet, "/api/status", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("状态接口错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	var status statusResponse
	decodeJSON(t, rec, &status)
	count := 0
	for _, event := range status.Events {
		if event.Kind == "upload" {
			count++
		}
	}
	return count
}

func TestDuplicateUploadDoesNotLogAnotherEvent(t *testing.T) {
	handler, _ := newTestHandler(t)

	body, contentType := uploadBody(t, "first.jpg", "same-photo-bytes")
	rec := request(t, handler, http.MethodPost, "/api/files/upload", body, contentType)
	if rec.Code != http.StatusCreated {
		t.Fatalf("首次上传状态码错误: %d", rec.Code)
	}

	body, contentType = uploadBody(t, "again.jpg", "same-photo-bytes")
	rec = request(t, handler, http.MethodPost, "/api/files/upload", body, contentType)
	if rec.Code != http.StatusOK {
		t.Fatalf("重复上传应返回 200，实际 %d", rec.Code)
	}
	var record files.Record
	decodeJSON(t, rec, &record)
	if !record.Duplicate {
		t.Fatalf("相同内容应标 duplicate: %+v", record)
	}
	if count := uploadEventCount(t, handler); count != 1 {
		t.Fatalf("重复上传不应再记「收到文件」事件，实际 %d 条", count)
	}
}

func TestDownloadOutgoing(t *testing.T) {
	handler, store := newTestHandler(t)
	path := filepath.Join(store.OutgoingDir(), "hello.txt")
	if err := os.WriteFile(path, []byte("hello"), 0644); err != nil {
		t.Fatal(err)
	}

	rec := request(t, handler, http.MethodGet, "/api/outgoing/hello.txt/download", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("下载状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	if rec.Body.String() != "hello" {
		t.Fatalf("下载内容错误: %s", rec.Body.String())
	}
}

func TestIndexPage(t *testing.T) {
	handler, _ := newTestHandler(t)

	rec := request(t, handler, http.MethodGet, "/", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("首页状态码错误: %d", rec.Code)
	}
	if !bytes.Contains(rec.Body.Bytes(), []byte("桌面端")) {
		t.Fatal("首页没有加载本地网页")
	}
}
