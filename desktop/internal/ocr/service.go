package ocr

import (
	"context"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"os"
	"sync"
	"time"

	"invoice-helper/desktop/internal/buyer"
)

const (
	ocrQueueSize  = 64
	ocrJobTimeout = 35 * time.Second
)

type jobTask struct {
	id   string
	path string
}

// Service 维护识别任务队列。小程序拍一张传一张，这里按到达顺序单 worker 串行识别：
// 本地模型吃满 CPU 时并发只会互相拖慢，排队反而总耗时更短、内存也更可控。
// 任务结果只存在内存里；重启后旧 id 查不到，客户端按「任务已丢失」处理并重拍。
type Service struct {
	engine  Engine
	profile func() buyer.Profile

	mu     sync.Mutex
	jobs   map[string]JobResult
	seq    uint64
	queue  chan jobTask
	closed bool

	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup
}

// NewService 创建识别服务并启动后台 worker；profile 提供当前抬头基准，用来提前判断不符。
func NewService(engine Engine, profile func() buyer.Profile) *Service {
	if engine == nil {
		engine = &MissingEngine{reason: "未配置本地 OCR 组件"}
	}
	if profile == nil {
		profile = func() buyer.Profile { return buyer.Profile{} }
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &Service{
		engine:  engine,
		profile: profile,
		jobs:    map[string]JobResult{},
		queue:   make(chan jobTask, ocrQueueSize),
		ctx:     ctx,
		cancel:  cancel,
	}
	s.wg.Add(1)
	go s.worker()
	return s
}

// Submit 把一张已落盘的照片加入识别队列，立刻返回任务 id。
func (s *Service) Submit(imagePath string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return "", fmt.Errorf("识别服务已停止")
	}
	s.seq++
	id := fmt.Sprintf("ocr-%d-%d", time.Now().UnixMilli(), s.seq)
	select {
	case s.queue <- jobTask{id: id, path: imagePath}:
		s.jobs[id] = JobResult{ID: id, Status: StatusQueued, Warnings: []string{}}
		return id, nil
	default:
		return "", fmt.Errorf("识别队列已满，请稍后再拍")
	}
}

// Jobs 按请求顺序返回任务状态；查不到的 id 当作失败（电脑端重启过任务就丢了）。
func (s *Service) Jobs(ids []string) []JobResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]JobResult, 0, len(ids))
	for _, id := range ids {
		if result, ok := s.jobs[id]; ok {
			result.Warnings = append([]string{}, result.Warnings...)
			out = append(out, result)
			continue
		}
		out = append(out, JobResult{
			ID:       id,
			Status:   StatusFailed,
			Warnings: []string{},
			Error:    "识别任务不存在（电脑端可能重启过），请重试或重拍",
		})
	}
	return out
}

// Close 停掉 worker 与本地 OCR 进程；桌面端退出时调用，避免留下孤儿进程。
func (s *Service) Close() {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.closed = true
	close(s.queue)
	s.cancel()
	s.mu.Unlock()

	s.wg.Wait()
	_ = s.engine.Close()
}

func (s *Service) worker() {
	defer s.wg.Done()
	for task := range s.queue {
		if s.ctx.Err() != nil {
			return
		}
		s.setStatus(task.id, StatusRunning)
		result := s.process(task)
		s.mu.Lock()
		s.jobs[task.id] = result
		s.mu.Unlock()
	}
}

func (s *Service) setStatus(id string, status string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := s.jobs[id]
	result.Status = status
	s.jobs[id] = result
}

func (s *Service) process(task jobTask) JobResult {
	result := JobResult{ID: task.id, Status: StatusFailed, Warnings: []string{}}
	width, height := imageSize(task.path)

	qr, hasQR := DecodeQR(task.path)
	ctx, cancel := context.WithTimeout(s.ctx, ocrJobTimeout)
	defer cancel()
	lines, ocrErr := s.engine.Recognize(ctx, task.path)

	var ocrFields Fields
	if ocrErr == nil {
		ocrFields = ExtractFieldsAuto(lines, width, height)
	}

	merged, sources, warnings := Merge(qr, hasQR, ocrFields)
	if ocrErr != nil {
		if !hasQR {
			result.Error = "识别失败：" + ocrErr.Error()
			return result
		}
		warnings = append(warnings, "文字识别失败（"+ocrErr.Error()+"），已按二维码结果填入号码、金额、日期")
	}
	if merged.Number == "" {
		result.Error = "没识别到发票号码，请对准发票重拍"
		result.Warnings = warnings
		return result
	}
	if len(merged.Number) != 8 && len(merged.Number) != 20 {
		warnings = append(warnings, fmt.Sprintf("识别出的发票号码是 %d 位，位数可疑，请到电脑端核对", len(merged.Number)))
	}

	profile := s.profile()
	result.Status = StatusDone
	result.Fields = merged
	result.Sources = sources
	result.Warnings = warnings
	result.BuyerMismatch = buyer.Mismatch(profile, merged.BuyerName, merged.BuyerTaxNo)
	return result
}

func imageSize(path string) (int, int) {
	file, err := os.Open(path)
	if err != nil {
		return 0, 0
	}
	defer file.Close()
	config, _, err := image.DecodeConfig(file)
	if err != nil {
		return 0, 0
	}
	return config.Width, config.Height
}
