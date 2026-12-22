package ocr

import "testing"

// rotateLinesTest 把正放图片的文字框转成侧拍照片里的坐标，用来构造两种侧拍方向。
func rotateLinesTest(lines []Line, width, height float64, ccw bool) []Line {
	out := make([]Line, len(lines))
	for i, l := range lines {
		n := l
		if ccw {
			n.MinX, n.MaxX = l.MinY, l.MaxY
			n.MinY, n.MaxY = width-l.MaxX, width-l.MinX
		} else {
			n.MinX, n.MaxX = height-l.MaxY, height-l.MinY
			n.MinY, n.MaxY = l.MinX, l.MaxX
		}
		out[i] = n
	}
	return out
}

func assertFullInvoiceFields(t *testing.T, fields Fields) {
	t.Helper()
	if fields.BuyerName != "深圳市甲有限公司" || fields.BuyerTaxNo != "91440300MA5TEST001" {
		t.Fatalf("购买方字段错误: %+v", fields)
	}
	if fields.SellerName != "别的公司" || fields.SellerTaxNo != "91440300MA5TEST009" {
		t.Fatalf("销售方字段错误: %+v", fields)
	}
	if fields.Number != "26932000001877489821" || fields.IssueDate != "2026-11-10" || fields.Total != "10500.00" {
		t.Fatalf("号码/日期/金额错误: %+v", fields)
	}
}

func TestExtractFieldsAutoUprightUnchanged(t *testing.T) {
	fields := ExtractFieldsAuto(fullInvoiceLines(), 1200, 800)
	assertFullInvoiceFields(t, fields)
}

// 原图是正放发票顺时针转 90° 拍的：逆时针旋回即可正放。
func TestExtractFieldsAutoSidewaysShiftsBack(t *testing.T) {
	upright := fullInvoiceLines()
	sideways := rotateLinesTest(upright, 1200, 800, false)
	if !looksSideways(sideways) {
		t.Fatal("旋转后的文字框应该是竖的")
	}
	fields := ExtractFieldsAuto(sideways, 800, 1200)
	assertFullInvoiceFields(t, fields)
}

// 反过来（逆时针转 90° 拍）也要能选对方向。
func TestExtractFieldsAutoSidewaysOppositeDirection(t *testing.T) {
	upright := fullInvoiceLines()
	sideways := rotateLinesTest(upright, 1200, 800, true)
	fields := ExtractFieldsAuto(sideways, 800, 1200)
	assertFullInvoiceFields(t, fields)
}

func TestExtractFieldsAutoLeavesHorizontalLinesAlone(t *testing.T) {
	upright := fullInvoiceLines()
	fields := ExtractFields(upright, 1200)
	auto := ExtractFieldsAuto(upright, 1200, 800)
	if auto != fields {
		t.Fatalf("横排文字不应触发旋转: auto=%+v direct=%+v", auto, fields)
	}
}
