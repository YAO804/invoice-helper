package ocr

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// DefaultEngine 按「环境变量 → 安装目录 ocr/ → 当前目录 ocr/」的顺序找本地 OCR 组件。
// 找不到时返回 MissingEngine：任务会明确报「组件未安装」，不会卡在识别中。
func DefaultEngine() Engine {
	cmd, args, err := FindSidecar()
	if err != nil {
		return &MissingEngine{reason: err.Error()}
	}
	return NewSidecar(cmd, args...)
}

// MissingEngine 表示本机还没放本地 OCR 组件。
type MissingEngine struct {
	reason string
}

func (m *MissingEngine) Recognize(ctx context.Context, imagePath string) ([]Line, error) {
	return nil, errors.New(m.reason)
}

func (m *MissingEngine) Close() error { return nil }

// sidecarCandidates 是安装包里可能放置旁路程序的相对路径。
// RapidOCR-json 体积小、运行快，排前面；PaddleOCR-json 兼容同一套 stdin/stdout JSON。
var sidecarCandidates = []string{
	// 官方 v0.2.0 包里的可执行文件叫 RapidOCR-json.exe（连字符），早期版本是下划线
	filepath.Join("ocr", "RapidOCR-json", "RapidOCR-json.exe"),
	filepath.Join("ocr", "RapidOCR-json", "RapidOCR_json.exe"),
	filepath.Join("ocr", "RapidOCR-json.exe"),
	filepath.Join("ocr", "RapidOCR_json.exe"),
	filepath.Join("ocr", "rapidocr-json", "RapidOCR-json.exe"),
	filepath.Join("ocr", "rapidocr-json", "RapidOCR_json.exe"),
	filepath.Join("ocr", "PaddleOCR-json", "PaddleOCR_json.exe"),
	filepath.Join("ocr", "PaddleOCR_json.exe"),
	filepath.Join("ocr", "paddleocr-json", "PaddleOCR_json.exe"),
}

// FindSidecar 返回旁路程序路径。环境变量 INVOICE_OCR_CMD 优先，方便开发时指定位置。
func FindSidecar() (string, []string, error) {
	if custom := strings.TrimSpace(os.Getenv("INVOICE_OCR_CMD")); custom != "" {
		if info, err := os.Stat(custom); err != nil || info.IsDir() {
			return "", nil, errors.New("环境变量 INVOICE_OCR_CMD 指向的 OCR 组件不存在：" + custom)
		}
		return custom, nil, nil
	}

	for _, dir := range sidecarSearchDirs() {
		for _, rel := range sidecarCandidates {
			path := filepath.Join(dir, rel)
			if info, err := os.Stat(path); err == nil && !info.IsDir() {
				return path, nil, nil
			}
		}
	}
	return "", nil, errors.New("本地 OCR 组件未安装：把 RapidOCR-json 或 PaddleOCR-json 放到程序目录的 ocr 文件夹后重启（或设置环境变量 INVOICE_OCR_CMD）")
}

func sidecarSearchDirs() []string {
	dirs := []string{}
	if exe, err := os.Executable(); err == nil {
		dirs = append(dirs, filepath.Dir(exe))
	}
	if wd, err := os.Getwd(); err == nil {
		dirs = append(dirs, wd)
		parent := filepath.Dir(wd)
		if parent != wd {
			dirs = append(dirs, parent)
		}
	}
	return dirs
}
