// Package ocr 负责把小程序拍来的发票照片变成一条可入台账的草稿字段。
//
// 一张照片走两条独立的路：
//   - 二维码解码：纯 Go、毫秒级，拿到发票号码、价税合计、开票日期（老票还有代码）
//   - 本地 OCR 模型：识别票面文字，主要补购买方名称与税号，并在二维码失败时兜底其余字段
//
// 合并规则是「二维码优先、OCR 补缺」：二维码内容确定且不会认错，OCR 结果只做补充，
// 两者冲突时保留二维码值并给出提醒。识别不出号码的视为失败，不让空号码混进台账。
package ocr

import "context"

// Fields 是一张发票照片能识别出的台账字段，字段名与台账 JSON 一致。
type Fields struct {
	Number      string `json:"number"`
	Code        string `json:"code"`
	Kind        string `json:"kind"`
	IssueDate   string `json:"issue_date"`
	Total       string `json:"total"`
	BuyerName   string `json:"buyer_name"`
	BuyerTaxNo  string `json:"buyer_tax_no"`
	SellerName  string `json:"seller_name"`
	SellerTaxNo string `json:"seller_tax_no"`
}

// Sources 记录每个字段的来源：qr（二维码）、ocr（文字识别）或空（未识别）。
type Sources struct {
	Number      string `json:"number"`
	Code        string `json:"code"`
	Kind        string `json:"kind"`
	IssueDate   string `json:"issue_date"`
	Total       string `json:"total"`
	BuyerName   string `json:"buyer_name"`
	BuyerTaxNo  string `json:"buyer_tax_no"`
	SellerName  string `json:"seller_name"`
	SellerTaxNo string `json:"seller_tax_no"`
}

const (
	SourceQR  = "qr"
	SourceOCR = "ocr"
)

// 识别任务状态。前端只认这四个值：queued/running 时继续轮询，done/failed 是终态。
const (
	StatusQueued  = "queued"
	StatusRunning = "running"
	StatusDone    = "done"
	StatusFailed  = "failed"
)

// Line 是 OCR 模型返回的一行文字及它的外包框（像素坐标）。
// 买、卖双方都有「名称 / 税号」，只能靠版面位置区分，所以坐标必须保留。
type Line struct {
	Text  string
	Score float64
	MinX  float64
	MinY  float64
	MaxX  float64
	MaxY  float64
}

// JobResult 是一次识别任务对外返回的状态与结果。
type JobResult struct {
	ID            string   `json:"id"`
	Status        string   `json:"status"`
	Fields        Fields   `json:"fields"`
	Sources       Sources  `json:"sources"`
	Warnings      []string `json:"warnings"`
	BuyerMismatch bool     `json:"buyer_mismatch"`
	Error         string   `json:"error"`
}

// Engine 是 OCR 引擎的最小接口。真实实现是本地旁路进程；测试注入假引擎。
type Engine interface {
	Recognize(ctx context.Context, imagePath string) ([]Line, error)
	Close() error
}
