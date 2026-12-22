package ocr

import "testing"

// 真实手机照片：竖排「购买方信息/销售方信息」被 OCR 认残，没有锚点；
// 右栏名称的框左边缘略越过版面中线，但中心在右半边。购买方仍是左栏。
func TestBuyerStaysLeftWhenPartyLabelsGarbled(t *testing.T) {
	lines := []Line{
		{Text: "发票号码：26512000003612650191", MinX: 776, MaxX: 989, MinY: 242, MaxY: 267},
		{Text: "开禁日期：2026年08月19日", MinX: 776, MaxX: 946, MinY: 270, MaxY: 292},
		{Text: "名称：成都亿佰特电子科技有限公司", MinX: 592, MaxX: 811, MinY: 343, MaxY: 371},
		{Text: "名券：宁波上航测绘股份有限公司", MinX: 158, MaxX: 361, MinY: 352, MaxY: 375},
		{Text: "统一社会信用代码/纳税人识别号：91510100594693114G", MinX: 592, MaxX: 985, MinY: 386, MaxY: 417},
		{Text: "统一社会信用代码/纳税人识别号：91330211255994457P", MinX: 155, MaxX: 543, MinY: 394, MaxY: 422},
	}

	fields := ExtractFieldsAuto(lines, 1080, 1215)
	if fields.BuyerName != "宁波上航测绘股份有限公司" || fields.BuyerTaxNo != "91330211255994457P" {
		t.Fatalf("购买方应取左栏: %+v", fields)
	}
	if fields.SellerName != "成都亿佰特电子科技有限公司" || fields.SellerTaxNo != "91510100594693114G" {
		t.Fatalf("销售方应取右栏: %+v", fields)
	}
	if fields.IssueDate != "2026-08-19" {
		t.Fatalf("开票日期标签认残时也要取出日期: %+v", fields)
	}
}

func TestExtractNameToleratesGarbledLabel(t *testing.T) {
	lines := []Line{
		{Text: "名券：宁波上航测绘股份有限公司", MinX: 158, MaxX: 361, MinY: 352, MaxY: 375},
	}
	if got := extractName(lines); got != "宁波上航测绘股份有限公司" {
		t.Fatalf("名券标签应兜底为名称: %q", got)
	}
}

func TestSourcesIncludeSellerFields(t *testing.T) {
	fields := ExtractFields(fullInvoiceLines(), 1200)
	sources := sourcesOfOCR(fields)
	if sources.SellerName != SourceOCR || sources.SellerTaxNo != SourceOCR {
		t.Fatalf("销售方字段来源应标 ocr: %+v", sources)
	}
}
