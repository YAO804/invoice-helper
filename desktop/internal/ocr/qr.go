package ocr

import (
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"math"
	"os"
	"strconv"
	"strings"

	"github.com/makiuchi-d/gozxing"
	"github.com/makiuchi-d/gozxing/qrcode"
)

// QRInvoice 是从照片里二维码解出的字段。二维码明文串与扫码收票完全一致。
type QRInvoice struct {
	Number    string
	Code      string
	Kind      string
	IssueDate string
	Total     string
}

// DecodeQR 在照片里找二维码并解析成发票字段；没找到或不是发票明文串都返回 false。
func DecodeQR(path string) (QRInvoice, bool) {
	raw, err := decodeQRText(path)
	if err != nil {
		return QRInvoice{}, false
	}
	return ParseInvoiceQR(raw)
}

func decodeQRText(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()

	img, _, err := image.Decode(file)
	if err != nil {
		return "", err
	}
	bitmap, err := gozxing.NewBinaryBitmapFromImage(img)
	if err != nil {
		return "", err
	}
	hints := map[gozxing.DecodeHintType]interface{}{
		gozxing.DecodeHintType_TRY_HARDER: true,
	}
	result, err := qrcode.NewQRCodeReader().Decode(bitmap, hints)
	if err != nil {
		return "", err
	}
	if result == nil || result.GetText() == "" {
		return "", errors.New("二维码内容为空")
	}
	return result.GetText(), nil
}

// ParseInvoiceQR 解析发票二维码明文串：版本,票种,代码,号码,金额,日期,校验码,CRC
//
// 与小程序 utils/einvoice.js 的 classifyQr / parseLegacyQr 同一口径：
// 至少 8 段、第 4 段是发票号码，链接型二维码不认。CRC 算法未公开，只忽略不校验。
func ParseInvoiceQR(raw string) (QRInvoice, bool) {
	parts := strings.Split(strings.TrimSpace(raw), ",")
	if len(parts) < 8 {
		return QRInvoice{}, false
	}
	number := strings.TrimSpace(parts[3])
	if number == "" {
		return QRInvoice{}, false
	}
	code := strings.TrimSpace(parts[2])
	return QRInvoice{
		Number:    number,
		Code:      code,
		Kind:      guessInvoiceType(strings.TrimSpace(parts[1]), number, code),
		IssueDate: formatQRDate(parts[5]),
		Total:     normalizeAmount(parts[4]),
	}, true
}

// guessInvoiceType 依据票种码与发票号码推断票种，规则与小程序端一致。
func guessInvoiceType(typeCode string, number string, code string) string {
	if len(number) == 20 {
		switch number[4] {
		case '8':
			return "航空运输电子客票行程单"
		case '9':
			return "铁路电子客票"
		}
		return "数电票"
	}
	switch typeCode {
	case "10":
		return "增值税电子普通发票"
	case "20":
		return "增值税电子专用发票"
	case "31":
		return "数电票"
	}
	if len(code) == 12 {
		return "增值税电子发票"
	}
	return "未知票种"
}

// formatQRDate 把 YYYYMMDD 格式化成 YYYY-MM-DD；认不出返回空串。
func formatQRDate(value string) string {
	text := strings.TrimSpace(value)
	if len(text) != 8 {
		return ""
	}
	for _, ch := range text {
		if ch < '0' || ch > '9' {
			return ""
		}
	}
	return text[:4] + "-" + text[4:6] + "-" + text[6:]
}

// normalizeAmount 把金额收成两位小数的字符串；空值或非正数返回空串。
func normalizeAmount(value string) string {
	text := strings.ReplaceAll(strings.TrimSpace(value), ",", "")
	if text == "" {
		return ""
	}
	number, err := strconv.ParseFloat(text, 64)
	if err != nil || number <= 0 {
		return ""
	}
	return strconv.FormatFloat(math.Round(number*100)/100, 'f', 2, 64)
}
