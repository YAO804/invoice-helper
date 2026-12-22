package ocr

import (
	"context"
	"errors"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/skip2/go-qrcode"

	"invoice-helper/desktop/internal/buyer"
)

type stubEngine struct {
	mu    sync.Mutex
	lines []Line
	err   error
	block chan struct{}
	calls int
}

func (e *stubEngine) Recognize(ctx context.Context, path string) ([]Line, error) {
	e.mu.Lock()
	e.calls++
	lines, err, block := e.lines, e.err, e.block
	e.mu.Unlock()
	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return lines, err
}

func (e *stubEngine) Close() error { return nil }

// waitJob 轮询任务直到进入终态；队列里只有一个 worker，正常情况下几毫秒内完成。
func waitJob(t *testing.T, service *Service, id string) JobResult {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		got := service.Jobs([]string{id})[0]
		if got.Status == StatusDone || got.Status == StatusFailed {
			return got
		}
		if time.Now().After(deadline) {
			t.Fatalf("任务 %s 在 3 秒内没有完成，当前 %+v", id, got)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func submit(t *testing.T, service *Service, path string) string {
	t.Helper()
	id, err := service.Submit(path)
	if err != nil {
		t.Fatalf("提交任务失败: %v", err)
	}
	return id
}

func TestServiceDoneWithMergedFieldsAndMismatch(t *testing.T) {
	engine := &stubEngine{lines: fullInvoiceLines()}
	profile := buyer.Profile{Name: "深圳市甲有限公司", TaxNo: "91440300MA5TEST009"}
	service := NewService(engine, func() buyer.Profile { return profile })
	t.Cleanup(service.Close)

	result := waitJob(t, service, submit(t, service, "photo.jpg"))
	if result.Status != StatusDone {
		t.Fatalf("应识别成功: %+v", result)
	}
	if result.Fields.BuyerName != "深圳市甲有限公司" || result.Fields.BuyerTaxNo != "91440300MA5TEST001" {
		t.Fatalf("抬头/税号错误: %+v", result.Fields)
	}
	if result.Sources.BuyerName != SourceOCR || result.Sources.Number != SourceOCR {
		t.Fatalf("来源标记错误: %+v", result.Sources)
	}
	if !result.BuyerMismatch {
		t.Fatalf("税号与基准不符应标 buyer_mismatch: %+v", result)
	}
	if result.Error != "" {
		t.Fatalf("成功任务不应带错误: %q", result.Error)
	}
}

func TestServicePrefersQRAndWarnsConflict(t *testing.T) {
	qrPath := filepath.Join(t.TempDir(), "qr.png")
	if err := qrcode.WriteFile("01,31,,26932000001877489821,10500.00,20261110,,277D", qrcode.Medium, 256, qrPath); err != nil {
		t.Fatal(err)
	}
	lines := fullInvoiceLines()
	lines[1] = line("发票号码：26932000001877489899", 760, 80)
	lines[10] = line("价税合计（大写） 玖拾玖元整 （小写）¥99.00", 100, 420)
	lines = append(lines, line("发票代码：044031900111", 100, 120))
	engine := &stubEngine{lines: lines}
	service := NewService(engine, func() buyer.Profile {
		return buyer.Profile{Name: "深圳市甲有限公司", TaxNo: "91440300MA5TEST001"}
	})
	t.Cleanup(service.Close)

	result := waitJob(t, service, submit(t, service, qrPath))
	if result.Status != StatusDone {
		t.Fatalf("应识别成功: %+v", result)
	}
	if result.Fields.Number != "26932000001877489821" || result.Fields.Total != "10500.00" {
		t.Fatalf("应取二维码的号码与金额: %+v", result.Fields)
	}
	if result.Fields.IssueDate != "2026-11-10" || result.Fields.Kind != "数电票" {
		t.Fatalf("日期/票种错误: %+v", result.Fields)
	}
	if result.Sources.Number != SourceQR || result.Sources.Total != SourceQR || result.Sources.IssueDate != SourceQR {
		t.Fatalf("二维码字段来源应为 qr: %+v", result.Sources)
	}
	if result.Sources.BuyerName != SourceOCR || result.Sources.BuyerTaxNo != SourceOCR {
		t.Fatalf("抬头/税号应来自 OCR: %+v", result.Sources)
	}
	if result.Fields.Code != "044031900111" || result.Sources.Code != SourceOCR {
		t.Fatalf("二维码没有的字段应由 OCR 补齐: %+v / %+v", result.Fields, result.Sources)
	}
	if result.BuyerMismatch {
		t.Fatalf("抬头税号与基准一致不应标不符: %+v", result)
	}
	joined := strings.Join(result.Warnings, "|")
	if !strings.Contains(joined, "发票号码") || !strings.Contains(joined, "价税合计") {
		t.Fatalf("冲突应产生提醒: %v", result.Warnings)
	}
}

func TestServiceFailsWithoutNumber(t *testing.T) {
	engine := &stubEngine{lines: []Line{
		line("购买方信息", 80, 150),
		line("名称：深圳市甲有限公司", 100, 190),
	}}
	service := NewService(engine, nil)
	t.Cleanup(service.Close)

	result := waitJob(t, service, submit(t, service, "photo.jpg"))
	if result.Status != StatusFailed {
		t.Fatalf("没有号码应判失败: %+v", result)
	}
	if !strings.Contains(result.Error, "没识别到发票号码") {
		t.Fatalf("失败文案不对: %q", result.Error)
	}
}

func TestServiceQROnlyWhenOCRFails(t *testing.T) {
	qrPath := filepath.Join(t.TempDir(), "qr.png")
	if err := qrcode.WriteFile("01,10,044031900111,12345678,176.5,20241028,12345,ABCD", qrcode.Medium, 256, qrPath); err != nil {
		t.Fatal(err)
	}
	engine := &stubEngine{err: errors.New("模型进程崩溃")}
	service := NewService(engine, nil)
	t.Cleanup(service.Close)

	result := waitJob(t, service, submit(t, service, qrPath))
	if result.Status != StatusDone {
		t.Fatalf("有二维码时应仍算成功: %+v", result)
	}
	if result.Fields.Number != "12345678" || result.Fields.Total != "176.50" || result.Fields.Code != "044031900111" {
		t.Fatalf("应填入二维码字段: %+v", result.Fields)
	}
	if result.Sources.Number != SourceQR {
		t.Fatalf("来源应为 qr: %+v", result.Sources)
	}
	joined := strings.Join(result.Warnings, "|")
	if !strings.Contains(joined, "文字识别失败") || !strings.Contains(joined, "模型进程崩溃") {
		t.Fatalf("应提醒文字识别失败: %v", result.Warnings)
	}
	if !strings.Contains(joined, "未识别到购买方抬头") || !strings.Contains(joined, "未识别到购买方税号") {
		t.Fatalf("应提醒缺抬头/税号: %v", result.Warnings)
	}
}

func TestServiceFailsWhenBothPathsFail(t *testing.T) {
	engine := &stubEngine{err: errors.New("模型未安装")}
	service := NewService(engine, nil)
	t.Cleanup(service.Close)

	result := waitJob(t, service, submit(t, service, "missing.jpg"))
	if result.Status != StatusFailed {
		t.Fatalf("两条路都失败应判失败: %+v", result)
	}
	if !strings.Contains(result.Error, "识别失败") || !strings.Contains(result.Error, "模型未安装") {
		t.Fatalf("失败原因应带引擎错误: %q", result.Error)
	}
}

func TestServiceWarnsSuspiciousNumberLength(t *testing.T) {
	// 二维码里的号码不是常见的 8 位或 20 位时仍放行，但要提醒人去电脑端核对
	qrPath := filepath.Join(t.TempDir(), "qr-short.png")
	if err := qrcode.WriteFile("01,31,,1234567890,10.00,20261110,,", qrcode.Medium, 256, qrPath); err != nil {
		t.Fatal(err)
	}
	service := NewService(&stubEngine{}, nil)
	t.Cleanup(service.Close)

	result := waitJob(t, service, submit(t, service, qrPath))
	if result.Status != StatusDone || result.Fields.Number != "1234567890" {
		t.Fatalf("可疑位数号码仍应返回让用户核对: %+v", result)
	}
	if !strings.Contains(strings.Join(result.Warnings, "|"), "位数可疑") {
		t.Fatalf("应提醒号码位数可疑: %v", result.Warnings)
	}
}

func TestJobsUnknownIDReturnsFailed(t *testing.T) {
	service := NewService(&stubEngine{}, nil)
	t.Cleanup(service.Close)
	got := service.Jobs([]string{"ocr-old-1"})
	if len(got) != 1 || got[0].ID != "ocr-old-1" || got[0].Status != StatusFailed {
		t.Fatalf("查不到的任务应返回失败: %+v", got)
	}
	if !strings.Contains(got[0].Error, "任务不存在") {
		t.Fatalf("失败原因不对: %q", got[0].Error)
	}
}

func TestServiceRejectsSubmitAfterClose(t *testing.T) {
	service := NewService(&stubEngine{}, nil)
	service.Close()
	service.Close() // 重复关闭不应 panic
	if _, err := service.Submit("photo.jpg"); err == nil || !strings.Contains(err.Error(), "已停止") {
		t.Fatalf("关闭后提交应报错，实际 %v", err)
	}
}

func TestServiceRejectsWhenQueueFull(t *testing.T) {
	release := make(chan struct{})
	defer close(release)
	engine := &stubEngine{block: release, lines: fullInvoiceLines()}
	service := NewService(engine, nil)
	t.Cleanup(service.Close)

	var fullErr error
	for i := 0; i < ocrQueueSize+5; i++ {
		_, err := service.Submit("photo.jpg")
		if err != nil {
			fullErr = err
			break
		}
	}
	if fullErr == nil || !strings.Contains(fullErr.Error(), "队列已满") {
		t.Fatalf("队列满时应报错，实际 %v", fullErr)
	}
}

// 侧拍照片：识别出的文字行是竖着的，服务应旋正坐标再取字段，不能把销售方当购买方。
func TestServiceHandlesSidewaysPhoto(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sideways.png")
	file, err := os.Create(path)
	if err != nil {
		t.Fatalf("创建测试图片失败: %v", err)
	}
	if err := png.Encode(file, image.NewRGBA(image.Rect(0, 0, 800, 1200))); err != nil {
		t.Fatalf("编码测试图片失败: %v", err)
	}
	file.Close()

	sideways := rotateLinesTest(fullInvoiceLines(), 1200, 800, false)
	engine := &stubEngine{lines: sideways}
	service := NewService(engine, nil)
	t.Cleanup(service.Close)

	result := waitJob(t, service, submit(t, service, path))
	if result.Status != StatusDone {
		t.Fatalf("侧拍照片应识别成功: %+v", result)
	}
	if result.Fields.BuyerName != "深圳市甲有限公司" || result.Fields.BuyerTaxNo != "91440300MA5TEST001" {
		t.Fatalf("侧拍照片应取到购买方而不是销售方: %+v", result.Fields)
	}
	if result.Sources.BuyerName != SourceOCR {
		t.Fatalf("购买方抬头来源应为 OCR: %+v", result.Sources)
	}
}
