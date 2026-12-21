package ocr

import (
	"strings"
	"testing"
)

// line 造一条文字行：x1,y1 是外框左上角，按常见行高 20 估算右下角。
func line(text string, x, y float64) Line {
	return Line{Text: text, MinX: x, MinY: y, MaxX: x + float64(len([]rune(text)))*14, MaxY: y + 20}
}

func fullInvoiceLines() []Line {
	return []Line{
		line("电子发票（普通发票）", 420, 40),
		line("发票号码：26932000001877489821", 760, 80),
		line("开票日期：2026年11月10日", 760, 110),
		line("购买方信息", 80, 150),
		line("名称：深圳市甲有限公司", 100, 190),
		line("统一社会信用代码/纳税人识别号：91440300MA5TEST001", 100, 225),
		line("销售方信息", 760, 150),
		line("名称：别的公司", 780, 190),
		line("纳税人识别号：91440300MA5TEST009", 780, 225),
		line("项目名称：*餐饮服务*餐费", 100, 330),
		line("价税合计（大写） 壹万零伍佰元整 （小写）¥10500.00", 100, 420),
	}
}

func TestExtractFieldsFromInvoiceLines(t *testing.T) {
	fields := ExtractFields(fullInvoiceLines(), 1200)
	if fields.BuyerName != "深圳市甲有限公司" {
		t.Fatalf("应取购买方抬头，实际 %q", fields.BuyerName)
	}
	if fields.BuyerTaxNo != "91440300MA5TEST001" {
		t.Fatalf("应取购买方税号，实际 %q", fields.BuyerTaxNo)
	}
	if fields.Number != "26932000001877489821" || fields.IssueDate != "2026-11-10" || fields.Total != "10500.00" {
		t.Fatalf("号码/日期/金额错误: %+v", fields)
	}
	if fields.Kind != "普通发票" {
		t.Fatalf("票种错误: %q", fields.Kind)
	}
}

func TestExtractBuyerFromSplitBoxes(t *testing.T) {
	lines := []Line{
		line("购买方信息", 80, 150),
		line("名称", 100, 190),
		line("深圳市乙有限公司", 150, 190),
		line("统一社会信用代码/纳税人识别号", 100, 225),
		line("9144 0300 MA5B TEST009", 310, 225),
		line("销售方信息", 760, 150),
		line("名称", 780, 190),
		line("销售方公司", 830, 190),
		line("纳税人识别号", 780, 225),
		line("91440300MA5TEST999", 900, 225),
	}
	fields := ExtractFields(lines, 1200)
	if fields.BuyerName != "深圳市乙有限公司" {
		t.Fatalf("分开的抬头框应能拼上，实际 %q", fields.BuyerName)
	}
	if fields.BuyerTaxNo != "91440300MA5BTEST009" {
		t.Fatalf("分开的税号框应去掉空格并转大写，实际 %q", fields.BuyerTaxNo)
	}
}

func TestExtractBuyerWithoutHeadingFallsBackToLeftHalf(t *testing.T) {
	lines := []Line{
		line("名称：小型公司", 100, 190),
		line("名称：右侧销售方", 800, 190),
	}
	fields := ExtractFields(lines, 1200)
	if fields.BuyerName != "小型公司" {
		t.Fatalf("没有购买方锚点时按左半版面兜底，实际 %q", fields.BuyerName)
	}
}

func TestExtractTotalPrefersXiaoxieLine(t *testing.T) {
	lines := []Line{
		line("税额 ¥13.00", 100, 380),
		line("价税合计（大写） 壹佰壹拾叁元整", 100, 410),
		line("（小写）¥113.00", 500, 410),
	}
	fields := ExtractFields(lines, 1200)
	if fields.Total != "113.00" {
		t.Fatalf("应取小写金额，实际 %q", fields.Total)
	}
}

func TestMergePrefersQRAndWarnsConflicts(t *testing.T) {
	qr := QRInvoice{
		Number: "26932000001877489821", Code: "", Kind: "数电票",
		IssueDate: "2026-11-10", Total: "10500.00",
	}
	ocrFields := Fields{
		Number: "26932000001877489899", IssueDate: "2026-11-10", Total: "99.00",
		Kind: "普通发票", BuyerName: "深圳市甲有限公司", BuyerTaxNo: "91440300MA5TEST001",
	}
	merged, sources, warnings := Merge(qr, true, ocrFields)
	if merged.Number != qr.Number || sources.Number != SourceQR {
		t.Fatalf("号码冲突时应取二维码值: %+v / %+v", merged, sources)
	}
	if merged.Total != "10500.00" || sources.Total != SourceQR {
		t.Fatalf("金额冲突时应取二维码值: %+v / %+v", merged, sources)
	}
	if merged.Kind != "数电票" || sources.Kind != SourceQR {
		t.Fatalf("票种应取二维码推断值: %+v / %+v", merged, sources)
	}
	if merged.BuyerName != "深圳市甲有限公司" || sources.BuyerName != SourceOCR {
		t.Fatalf("抬头应来自 OCR: %+v / %+v", merged, sources)
	}
	if sources.IssueDate != SourceQR {
		t.Fatalf("日期一致也应取二维码来源: %+v", sources)
	}
	joined := strings.Join(warnings, "|")
	if !strings.Contains(joined, "发票号码") || !strings.Contains(joined, "价税合计") {
		t.Fatalf("冲突应给出提醒: %v", warnings)
	}
	if strings.Contains(joined, "开票日期") {
		t.Fatalf("日期一致不应报冲突: %v", warnings)
	}
}

func TestMergeWarnsMissingBuyerFields(t *testing.T) {
	qr := QRInvoice{Number: "12345678", Kind: "增值税电子普通发票", IssueDate: "2024-10-28", Total: "176.50", Code: "044031900111"}
	merged, sources, warnings := Merge(qr, true, Fields{})
	if merged.BuyerName != "" || merged.BuyerTaxNo != "" {
		t.Fatalf("没有 OCR 结果时抬头/税号应为空: %+v", merged)
	}
	if sources.Number != SourceQR || sources.BuyerName != "" {
		t.Fatalf("来源标记不对: %+v", sources)
	}
	joined := strings.Join(warnings, "|")
	if !strings.Contains(joined, "购买方抬头") || !strings.Contains(joined, "购买方税号") {
		t.Fatalf("应提醒缺抬头和税号: %v", warnings)
	}
}
