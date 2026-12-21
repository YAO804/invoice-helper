package ocr

import (
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"testing"

	"github.com/skip2/go-qrcode"
)

func TestParseInvoiceQR(t *testing.T) {
	qr, ok := ParseInvoiceQR("01,31,,26932000001877489821,10500.00,20261110,,277D")
	if !ok {
		t.Fatal("数电票二维码应能解析")
	}
	if qr.Number != "26932000001877489821" || qr.Code != "" || qr.Kind != "数电票" {
		t.Fatalf("数电票字段错误: %+v", qr)
	}
	if qr.IssueDate != "2026-11-10" || qr.Total != "10500.00" {
		t.Fatalf("日期/金额错误: %+v", qr)
	}

	legacy, ok := ParseInvoiceQR("01,10,044031900111,12345678,176.5,20241028,12345,ABCD")
	if !ok {
		t.Fatal("老版电子发票二维码应能解析")
	}
	if legacy.Code != "044031900111" || legacy.Kind != "增值税电子普通发票" || legacy.Total != "176.50" {
		t.Fatalf("老票字段错误: %+v", legacy)
	}

	if _, ok := ParseInvoiceQR("https://example.com/invoice?id=1"); ok {
		t.Fatal("链接型二维码不应解析成发票")
	}
	if _, ok := ParseInvoiceQR("01,31,,,10.00,20261110,,"); ok {
		t.Fatal("没有发票号码应判定不是有效发票二维码")
	}
}

func TestDecodeQRFromImage(t *testing.T) {
	path := filepath.Join(t.TempDir(), "invoice-qr.png")
	content := "01,31,,26932000001877489821,10500.00,20261110,,277D"
	if err := qrcode.WriteFile(content, qrcode.Medium, 256, path); err != nil {
		t.Fatalf("生成二维码图片失败: %v", err)
	}

	qr, ok := DecodeQR(path)
	if !ok {
		t.Fatal("应从图片里解出二维码")
	}
	if qr.Number != "26932000001877489821" || qr.Total != "10500.00" || qr.IssueDate != "2026-11-10" {
		t.Fatalf("解码结果错误: %+v", qr)
	}

	blank := filepath.Join(t.TempDir(), "blank.png")
	file, err := os.Create(blank)
	if err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 40, 40))
	for y := 0; y < 40; y++ {
		for x := 0; x < 40; x++ {
			img.Set(x, y, color.White)
		}
	}
	if err := png.Encode(file, img); err != nil {
		t.Fatal(err)
	}
	_ = file.Close()
	if _, ok := DecodeQR(blank); ok {
		t.Fatal("纯白图里不应解出二维码")
	}
}
