package api

import (
	"time"

	"invoice-helper/desktop/internal/auth"
	"invoice-helper/desktop/internal/buyer"
	"invoice-helper/desktop/internal/files"
	"invoice-helper/desktop/internal/ledger"
	"invoice-helper/desktop/internal/ocr"
	"invoice-helper/desktop/internal/registry"
)

const (
	// serviceVersion 会在控制台「服务状态」里显示。
	// 用户报「界面没变化」时先看这里：版本没变就是还在跑旧进程，不是代码问题。
	serviceVersion      = "0.7.1"
	onlineWindowSeconds = 45
)

type deps struct {
	store      *files.Store
	ledger     *ledger.Store
	registry   *registry.Registry
	addr       string
	startedAt  time.Time
	auth       *auth.Store
	challenges *auth.Challenges
	// buyer 存「本单位抬头 + 税号」基准；没配置时列表不会给别人贴「抬头不符」标
	buyer *buyer.Store
	// ocr 是拍照识别任务服务：照片落盘后异步排队识别，手机轮询结果
	ocr *ocr.Service
}
