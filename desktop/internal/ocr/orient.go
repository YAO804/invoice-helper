package ocr

import "strings"

// 手机竖着拿拍横版发票时，照片里的文字行是竖的（框高大于框宽）。
// OCR 能把字认出来，但提取字段靠坐标分购买方/销售方，竖着算会把右边当左边，
// 甚至把销售方当成购买方。这里只旋转文字框坐标，不重新识别，省一次模型耗时。
const sidewaysRatio = 1.4

// ExtractFieldsAuto 与 ExtractFields 相同，但照片侧拍（文字框大多竖着）时
// 先判断正反方向、把坐标旋回正向再提取。
func ExtractFieldsAuto(lines []Line, width, height int) Fields {
	if !looksSideways(lines) || width <= 0 || height <= 0 {
		return ExtractFields(lines, width)
	}
	w, h := float64(width), float64(height)
	ccw := rotateLines(lines, w, h, true)
	cw := rotateLines(lines, w, h, false)
	// 旋转 90° 后图片的新宽度是原高度
	ccwFields := ExtractFields(ccw, height)
	cwFields := ExtractFields(cw, height)
	if orientationScore(ccw, ccwFields, height) >= orientationScore(cw, cwFields, height) {
		return ccwFields
	}
	return cwFields
}

// looksSideways 看过半数的非空文字框是否竖长。
func looksSideways(lines []Line) bool {
	tall, total := 0, 0
	for _, line := range lines {
		w := line.MaxX - line.MinX
		h := line.MaxY - line.MinY
		if w <= 0 || h <= 0 {
			continue
		}
		total++
		if h > w*sidewaysRatio {
			tall++
		}
	}
	return total > 0 && tall*2 > total
}

// rotateLines 把整张图连文字框一起旋转 90°。
// ccw=true 是逆时针：旧图右边缘转到顶部，对应正放的发票（表头在上）。
func rotateLines(lines []Line, width, height float64, ccw bool) []Line {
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

// orientationScore 判断哪一边才是正放：表头（发票号码/开票日期/电子发票）在上方才对。
// 表头认不出时退回字段完整度，仍相同默认逆时针。
func orientationScore(lines []Line, fields Fields, height int) int {
	score := 0
	if height > 0 {
		for _, line := range lines {
			if !containsAny(line.Text, []string{"电子发票", "发票号码", "开票日期"}) {
				continue
			}
			center := (line.MinY + line.MaxY) / 2
			if center <= float64(height)*0.35 {
				score += 4
			} else if center >= float64(height)*0.65 {
				score -= 4
			}
		}
	}
	for _, value := range []string{
		fields.Number, fields.IssueDate, fields.Total, fields.Kind,
		strings.TrimSpace(fields.BuyerName), strings.TrimSpace(fields.BuyerTaxNo),
		strings.TrimSpace(fields.SellerName), strings.TrimSpace(fields.SellerTaxNo),
	} {
		if value != "" {
			score++
		}
	}
	return score
}
