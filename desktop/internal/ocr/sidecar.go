package ocr

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	// sidecarCallTimeout 是单张图片的识别上限。本地 CPU 模型通常 1–3 秒，
	// 十几秒还没结果说明模型卡死或图片异常，要杀掉进程让下一张重来。
	sidecarCallTimeout = 20 * time.Second
	sidecarCodeOK      = 100
	sidecarCodeNoText  = 101
	sidecarCodeNoText2 = 102
)

// Sidecar 通过子进程调用本地 OCR 模型（RapidOCR-json / PaddleOCR-json）。
//
// 两个程序都支持常驻模式：启动后往 stdin 逐行写 {"image_path":"..."}，
// stdout 输出一个 JSON 结果。常驻是为了模型只加载一次，不用每张照片都等启动。
// 识别串行执行——调用方（Service）只有一个 worker，这里再加锁兜底。
type Sidecar struct {
	cmd         string
	args        []string
	callTimeout time.Duration

	mu     sync.Mutex
	proc   *exec.Cmd
	stdin  io.WriteCloser
	stdout *bufio.Reader
}

// NewSidecar 用给定的可执行文件与参数创建旁路引擎；命令找不到在首次识别时才报错。
func NewSidecar(cmd string, args ...string) *Sidecar {
	return &Sidecar{cmd: cmd, args: args, callTimeout: sidecarCallTimeout}
}

// Recognize 发送一张图片路径并等待识别结果。
func (s *Sidecar) Recognize(ctx context.Context, imagePath string) ([]Line, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if err := s.ensureStarted(); err != nil {
		return nil, err
	}
	if err := s.writeRequest(imagePath); err != nil {
		s.stopLocked()
		return nil, err
	}

	reader := s.stdout
	result := make(chan sidecarReadResult, 1)
	go func() {
		lines, err := readSidecarResponse(reader)
		result <- sidecarReadResult{lines: lines, err: err}
	}()

	timeout := s.callTimeout
	if timeout <= 0 {
		timeout = sidecarCallTimeout
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()

	select {
	case <-ctx.Done():
		s.stopLocked()
		return nil, ctx.Err()
	case <-timer.C:
		s.stopLocked()
		return nil, errors.New("本地 OCR 识别超时")
	case out := <-result:
		if out.err != nil {
			s.stopLocked()
			return nil, out.err
		}
		return out.lines, nil
	}
}

type sidecarReadResult struct {
	lines []Line
	err   error
}

func (s *Sidecar) ensureStarted() error {
	if s.proc != nil {
		return nil
	}
	if strings.TrimSpace(s.cmd) == "" {
		return errors.New("未配置本地 OCR 组件")
	}

	cmd := exec.Command(s.cmd, s.args...)
	// 旁路程序通常按自己所在目录找 models/，不设工作目录会找不到模型。
	cmd.Dir = filepath.Dir(s.cmd)
	hideWindow(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("连接本地 OCR 组件输出失败: %v", err)
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return fmt.Errorf("连接本地 OCR 组件输入失败: %v", err)
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动本地 OCR 组件失败: %v", err)
	}

	s.proc = cmd
	s.stdin = stdin
	s.stdout = bufio.NewReaderSize(stdout, 64*1024)
	return nil
}

func (s *Sidecar) writeRequest(imagePath string) error {
	// 旁路进程的工作目录是自己的安装目录，相对路径会解析错；统一转绝对路径再发。
	absPath, err := filepath.Abs(imagePath)
	if err != nil {
		absPath = imagePath
	}
	payload, err := json.Marshal(map[string]string{"image_path": filepath.ToSlash(absPath)})
	if err != nil {
		return err
	}
	if _, err := s.stdin.Write(append(payload, '\n')); err != nil {
		return fmt.Errorf("本地 OCR 组件通信失败: %v", err)
	}
	return nil
}

func (s *Sidecar) stopLocked() {
	if s.stdin != nil {
		_ = s.stdin.Close()
	}
	if s.proc != nil {
		if s.proc.Process != nil {
			_ = s.proc.Process.Kill()
		}
		_ = s.proc.Wait()
	}
	s.proc = nil
	s.stdin = nil
	s.stdout = nil
}

// Close 结束旁路进程；下次 Recognize 会重新拉起。
func (s *Sidecar) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopLocked()
	return nil
}

// readSidecarResponse 逐行读 stdout，跳过启动日志，找到第一行带 code 的 JSON。
func readSidecarResponse(reader *bufio.Reader) ([]Line, error) {
	for {
		raw, readErr := reader.ReadString('\n')
		if text := strings.TrimSpace(raw); text != "" {
			lines, isResponse, err := parseSidecarLine(text)
			if isResponse {
				return lines, err
			}
		}
		if readErr != nil {
			return nil, fmt.Errorf("本地 OCR 组件已退出或无响应: %v", readErr)
		}
	}
}

type sidecarResponse struct {
	Code int             `json:"code"`
	Data json.RawMessage `json:"data"`
}

func parseSidecarLine(text string) ([]Line, bool, error) {
	var resp sidecarResponse
	if err := json.Unmarshal([]byte(text), &resp); err != nil || resp.Code == 0 {
		return nil, false, nil
	}
	if resp.Code == sidecarCodeNoText || resp.Code == sidecarCodeNoText2 {
		return []Line{}, true, nil
	}
	if resp.Code != sidecarCodeOK {
		return nil, true, fmt.Errorf("本地 OCR 识别失败(code=%d): %s", resp.Code, sidecarErrorText(resp.Data))
	}
	lines, err := parseSidecarItems(resp.Data)
	return lines, true, err
}

func sidecarErrorText(data json.RawMessage) string {
	if len(data) == 0 {
		return "未知错误"
	}
	var message string
	if err := json.Unmarshal(data, &message); err == nil {
		return message
	}
	return string(data)
}

type sidecarItem struct {
	Box   json.RawMessage `json:"box"`
	Text  string          `json:"text"`
	Score float64         `json:"score"`
}

func parseSidecarItems(data json.RawMessage) ([]Line, error) {
	if len(data) == 0 || string(data) == "null" {
		return []Line{}, nil
	}
	var items []sidecarItem
	if err := json.Unmarshal(data, &items); err != nil {
		return nil, fmt.Errorf("本地 OCR 返回格式无法解析: %v", err)
	}
	lines := make([]Line, 0, len(items))
	for _, item := range items {
		text := strings.TrimSpace(item.Text)
		if text == "" {
			continue
		}
		line := Line{Text: text, Score: item.Score}
		if box, ok := parseSidecarBox(item.Box); ok {
			line.MinX, line.MinY, line.MaxX, line.MaxY = box[0], box[1], box[2], box[3]
		}
		lines = append(lines, line)
	}
	return lines, nil
}

// parseSidecarBox 兼容两种包围盒格式：
// 新格式 [[x,y],[x,y],[x,y],[x,y]]，老格式 [x1,y1,x2,y2,x3,y3,x4,y4]。
func parseSidecarBox(raw json.RawMessage) ([4]float64, bool) {
	var out [4]float64
	if len(raw) == 0 {
		return out, false
	}
	var points [][]float64
	if err := json.Unmarshal(raw, &points); err == nil && len(points) > 0 {
		return boxFromPoints(points), true
	}
	var flat []float64
	if err := json.Unmarshal(raw, &flat); err == nil && len(flat) >= 8 {
		points = make([][]float64, 0, len(flat)/2)
		for i := 0; i+1 < len(flat); i += 2 {
			points = append(points, []float64{flat[i], flat[i+1]})
		}
		return boxFromPoints(points), true
	}
	return out, false
}

func boxFromPoints(points [][]float64) [4]float64 {
	minX, minY := points[0][0], points[0][1]
	maxX, maxY := minX, minY
	for _, point := range points {
		if len(point) < 2 {
			continue
		}
		if point[0] < minX {
			minX = point[0]
		}
		if point[0] > maxX {
			maxX = point[0]
		}
		if point[1] < minY {
			minY = point[1]
		}
		if point[1] > maxY {
			maxY = point[1]
		}
	}
	return [4]float64{minX, minY, maxX, maxY}
}
