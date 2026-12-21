package ocr

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestSidecarHelperProcess 只在子进程里运行（被测试当假旁路程序拉起）。
// 启动后先打几行日志，再按 stdin 逐行读 {"image_path":...}，按模式回一行 JSON。
func TestSidecarHelperProcess(t *testing.T) {
	if os.Getenv("GO_WANT_SIDECAR_HELPER") != "1" {
		return
	}
	mode := os.Getenv("SIDECAR_FAKE_MODE")
	fmt.Println("[INFO] RapidOCR-json starting...")
	fmt.Println("model loaded: chinese_v4")
	if mode == "silent" {
		time.Sleep(30 * time.Second)
		return
	}
	reader := bufio.NewReader(os.Stdin)
	for {
		raw, err := reader.ReadString('\n')
		if err != nil {
			return
		}
		var req struct {
			ImagePath string `json:"image_path"`
		}
		_ = json.Unmarshal([]byte(strings.TrimSpace(raw)), &req)
		switch mode {
		case "notext":
			fmt.Println(`{"code":101,"data":"no text detected"}`)
		case "error":
			fmt.Println(`{"code":200,"data":"model file missing"}`)
		case "echo":
			fmt.Printf("{\"code\":100,\"data\":[{\"box\":[[10,20],[210,20],[210,40],[10,40]],\"text\":%q,\"score\":0.99}]}\n", req.ImagePath)
		default:
			fmt.Println(`{"code":100,"data":[{"box":[[10,20],[210,20],[210,40],[10,40]],"text":"发票号码：12345678","score":0.99},{"box":[1,2,3,4,5,6,7,8],"text":"名称","score":0.9}]}`)
		}
	}
}

func newFakeSidecar(t *testing.T, mode string) *Sidecar {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatalf("取测试进程路径失败: %v", err)
	}
	t.Setenv("GO_WANT_SIDECAR_HELPER", "1")
	t.Setenv("SIDECAR_FAKE_MODE", mode)
	sidecar := NewSidecar(exe, "-test.run=^TestSidecarHelperProcess$")
	t.Cleanup(func() { _ = sidecar.Close() })
	return sidecar
}

func TestSidecarSkipsLogLinesAndParsesBothBoxFormats(t *testing.T) {
	sidecar := newFakeSidecar(t, "ok")
	lines, err := sidecar.Recognize(context.Background(), "photo.jpg")
	if err != nil {
		t.Fatalf("识别应成功: %v", err)
	}
	if len(lines) != 2 {
		t.Fatalf("应解析出 2 行，实际 %d", len(lines))
	}
	first := lines[0]
	if first.Text != "发票号码：12345678" || first.MinX != 10 || first.MinY != 20 || first.MaxX != 210 || first.MaxY != 40 {
		t.Fatalf("新格式包围盒解析错误: %+v", first)
	}
	if first.Score != 0.99 {
		t.Fatalf("置信度错误: %v", first.Score)
	}
	second := lines[1]
	if second.MinX != 1 || second.MinY != 2 || second.MaxX != 7 || second.MaxY != 8 {
		t.Fatalf("老格式扁平包围盒解析错误: %+v", second)
	}
}

func TestSidecarSendsAbsolutePathAndRestartsAfterClose(t *testing.T) {
	sidecar := newFakeSidecar(t, "echo")
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	rel := filepath.Join("sub", "photo.jpg")

	lines, err := sidecar.Recognize(context.Background(), rel)
	if err != nil {
		t.Fatalf("识别应成功: %v", err)
	}
	sent := lines[0].Text
	if strings.Contains(sent, `\`) {
		t.Fatalf("发给旁路的路径应统一成斜杠: %q", sent)
	}
	want := filepath.ToSlash(filepath.Join(wd, rel))
	if sent != want {
		t.Fatalf("应发绝对路径 %q，实际 %q", want, sent)
	}

	if err := sidecar.Close(); err != nil {
		t.Fatalf("关闭失败: %v", err)
	}
	lines, err = sidecar.Recognize(context.Background(), rel)
	if err != nil {
		t.Fatalf("关闭后再次识别应重新拉起进程: %v", err)
	}
	if lines[0].Text != want {
		t.Fatalf("重启后结果不对: %q", lines[0].Text)
	}
}

func TestSidecarNoTextCodeReturnsEmpty(t *testing.T) {
	sidecar := newFakeSidecar(t, "notext")
	lines, err := sidecar.Recognize(context.Background(), "photo.jpg")
	if err != nil {
		t.Fatalf("无文字不应报错: %v", err)
	}
	if len(lines) != 0 {
		t.Fatalf("无文字应返回空切片，实际 %+v", lines)
	}
}

func TestSidecarErrorCodeSurfacesMessage(t *testing.T) {
	sidecar := newFakeSidecar(t, "error")
	_, err := sidecar.Recognize(context.Background(), "photo.jpg")
	if err == nil {
		t.Fatal("非 100 的 code 应报错")
	}
	if !strings.Contains(err.Error(), "code=200") || !strings.Contains(err.Error(), "model file missing") {
		t.Fatalf("报错应带 code 与原因: %v", err)
	}
}

func TestSidecarTimeoutKillsAndRestarts(t *testing.T) {
	sidecar := newFakeSidecar(t, "silent")
	sidecar.callTimeout = 150 * time.Millisecond
	start := time.Now()
	_, err := sidecar.Recognize(context.Background(), "photo.jpg")
	if err == nil || !strings.Contains(err.Error(), "超时") {
		t.Fatalf("超时应报错，实际 %v", err)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatalf("超时后应尽快返回，实际耗时 %v", time.Since(start))
	}
	// 超时杀进程后，下次识别必须重新拉起（这里仍会超时，但不能再卡更久）
	sidecar.callTimeout = 120 * time.Millisecond
	_, err = sidecar.Recognize(context.Background(), "photo.jpg")
	if err == nil || !strings.Contains(err.Error(), "超时") {
		t.Fatalf("重启后再超时应报错，实际 %v", err)
	}
}

func TestSidecarContextCancelStopsWait(t *testing.T) {
	sidecar := newFakeSidecar(t, "silent")
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Millisecond)
	defer cancel()
	_, err := sidecar.Recognize(ctx, "photo.jpg")
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("ctx 到期应返回 DeadlineExceeded，实际 %v", err)
	}
}

func TestSidecarMissingCommandReportsStartFailure(t *testing.T) {
	sidecar := NewSidecar(filepath.Join(t.TempDir(), "no-such-ocr.exe"))
	defer sidecar.Close()
	_, err := sidecar.Recognize(context.Background(), "photo.jpg")
	if err == nil || !strings.Contains(err.Error(), "启动本地 OCR 组件失败") {
		t.Fatalf("命令不存在应报启动失败，实际 %v", err)
	}
}

func TestParseSidecarLineIgnoresLogs(t *testing.T) {
	for _, text := range []string{"[INFO] loading model", "not json", `{"data":[]}`} {
		if _, isResponse, _ := parseSidecarLine(text); isResponse {
			t.Fatalf("日志行不应识别为响应: %q", text)
		}
	}
	lines, isResponse, err := parseSidecarLine(`{"code":100,"data":[{"box":[[0,0],[10,0],[10,5],[0,5]],"text":"  增值税发票  ","score":0.8}]}`)
	if !isResponse || err != nil {
		t.Fatalf("合法响应解析失败: %v", err)
	}
	if len(lines) != 1 || lines[0].Text != "增值税发票" {
		t.Fatalf("应去掉文字首尾空白: %+v", lines)
	}
}
