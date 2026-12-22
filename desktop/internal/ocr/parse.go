package ocr

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"invoice-helper/desktop/internal/buyer"
)

var (
	moneyPattern  = regexp.MustCompile(`[¥￥]?\s*(\d[\d,]*\.\d{1,2})`)
	datePattern   = regexp.MustCompile(`(\d{4})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})`)
	digitRun      = regexp.MustCompile(`\d+`)
	taxPattern    = regexp.MustCompile(`[0-9A-Z]{15,20}`)
	nameLabels    = []string{"购买方名称", "名称"}
	taxLabels     = []string{"统一社会信用代码/纳税人识别号", "统一社会信用代码", "纳税人识别号", "税号"}
	partyLabels   = append(append([]string{}, nameLabels...), taxLabels...)
	numberLabels  = []string{"发票号码"}
	codeLabels    = []string{"发票代码"}
	dateLabels    = []string{"开票日期"}
	fieldLabels   = append(append(append([]string{}, partyLabels...), numberLabels...), append(codeLabels, dateLabels...)...)
	detailKeyword = []string{"项目名称", "货物或应税", "服务名称", "规格型号"}
)

// ExtractFields 从 OCR 文字行里抽台账需要的字段。
//
// 坐标必须带上：发票上购买方与销售方都有「名称 / 税号」，只按文字找第一个会抓到销售方。
// 发票版式固定左购右销：先按「购买方信息」「销售方信息」锚点算出两栏分界，
// 没有锚点（竖排标签常被 OCR 认残）时退回版面中线。
func ExtractFields(lines []Line, imageWidth int) Fields {
	clean := cleanLines(lines)
	ordered := sortLines(clean)
	buyerLines := buyerRegion(ordered, imageWidth)
	sellerLines := sellerRegion(ordered, imageWidth)

	fields := Fields{
		BuyerName:   extractName(buyerLines),
		BuyerTaxNo:  extractTaxNo(buyerLines),
		SellerName:  extractName(sellerLines),
		SellerTaxNo: extractTaxNo(sellerLines),
		Number:      extractNumber(ordered),
		Code:        extractCode(ordered),
		IssueDate:   extractIssueDate(ordered),
		Total:       extractTotal(ordered),
	}
	fields.Kind = extractKind(ordered, fields.Number)
	return fields
}

// Merge 把二维码字段与 OCR 字段合成最终结果。
//
// 二维码是确定信息：它有的字段直接采用；OCR 只补二维码没有的字段（主要是购买方抬头与税号）。
// 两边都有但不一致时保留二维码值并记一条提醒，让人知道这张票有可疑之处。
func Merge(qr QRInvoice, hasQR bool, ocrFields Fields) (Fields, Sources, []string) {
	out := ocrFields
	sources := sourcesOfOCR(ocrFields)
	warnings := []string{}

	if hasQR {
		applyQRField("发票号码", qr.Number, ocrFields.Number, &out.Number, &sources.Number, &warnings)
		applyQRField("发票代码", qr.Code, ocrFields.Code, &out.Code, &sources.Code, &warnings)
		applyQRField("开票日期", qr.IssueDate, ocrFields.IssueDate, &out.IssueDate, &sources.IssueDate, &warnings)
		applyQRField("价税合计", qr.Total, normalizeAmount(ocrFields.Total), &out.Total, &sources.Total, &warnings)
		// 票种文案两端口径不完全一致，不做冲突比较，二维码有就按二维码的
		if qr.Kind != "" {
			out.Kind = qr.Kind
			sources.Kind = SourceQR
		}
	}

	if out.BuyerName == "" {
		warnings = append(warnings, "未识别到购买方抬头")
	}
	if out.BuyerTaxNo == "" {
		warnings = append(warnings, "未识别到购买方税号")
	}
	return out, sources, warnings
}

func applyQRField(label string, qrValue string, ocrValue string, target *string, source *string, warnings *[]string) {
	qrValue = strings.TrimSpace(qrValue)
	if qrValue == "" {
		return
	}
	if strings.TrimSpace(ocrValue) != "" && strings.TrimSpace(ocrValue) != qrValue {
		*warnings = append(*warnings, "二维码与票面识别的"+label+"不一致，已按二维码结果填入")
	}
	*target = qrValue
	*source = SourceQR
}

func sourcesOfOCR(fields Fields) Sources {
	return Sources{
		Number:      sourceIf(fields.Number),
		Code:        sourceIf(fields.Code),
		Kind:        sourceIf(fields.Kind),
		IssueDate:   sourceIf(fields.IssueDate),
		Total:       sourceIf(fields.Total),
		BuyerName:   sourceIf(fields.BuyerName),
		BuyerTaxNo:  sourceIf(fields.BuyerTaxNo),
		SellerName:  sourceIf(fields.SellerName),
		SellerTaxNo: sourceIf(fields.SellerTaxNo),
	}
}

func sourceIf(value string) string {
	if value == "" {
		return ""
	}
	return SourceOCR
}

func cleanLines(lines []Line) []Line {
	out := make([]Line, 0, len(lines))
	for _, line := range lines {
		line.Text = strings.TrimSpace(line.Text)
		if line.Text != "" {
			out = append(out, line)
		}
	}
	return out
}

func sortLines(lines []Line) []Line {
	out := append([]Line(nil), lines...)
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].MinY != out[j].MinY {
			return out[i].MinY < out[j].MinY
		}
		return out[i].MinX < out[j].MinX
	})
	return out
}

// partySplit 返回左栏（购买方）与右栏（销售方）的分界 X 坐标。
// 销售方标签贴在右栏左侧，有它时比版面中线更准；标签认残时按版面中线分左右。
// 过滤用文字框中心而不是左边缘，否则右栏较长的名称偶发越过中线偏左时会串栏。
func partySplit(buyerAnchor Line, hasBuyer bool, sellerAnchor Line, hasSeller bool, imageWidth int) float64 {
	split := 0.0
	if imageWidth > 0 {
		split = float64(imageWidth) * 0.5
	}
	if hasSeller && sellerAnchor.MinX > 0 && (!hasBuyer || sellerAnchor.MinX > buyerAnchor.MinX) {
		split = sellerAnchor.MinX
	}
	return split
}

// buyerRegion 圈出购买方信息所在的文字行（版面左栏）。
func buyerRegion(lines []Line, imageWidth int) []Line {
	buyerAnchor, hasBuyer := findAnchor(lines, "购买方")
	sellerAnchor, hasSeller := findAnchor(lines, "销售方")
	split := partySplit(buyerAnchor, hasBuyer, sellerAnchor, hasSeller, imageWidth)

	minY := 0.0
	if hasBuyer {
		minY = buyerAnchor.MinY - 4
	}
	out := make([]Line, 0, len(lines))
	for _, line := range lines {
		if strings.Contains(line.Text, "销售方") || isDetailLine(line.Text) {
			continue
		}
		if hasBuyer && line.MinY < minY {
			continue
		}
		if split > 0 && (line.MinX+line.MaxX)/2 >= split {
			continue
		}
		out = append(out, line)
	}
	return out
}

// sellerRegion 圈出销售方信息所在的文字行（版面右栏），与 buyerRegion 共用同一条分界。
func sellerRegion(lines []Line, imageWidth int) []Line {
	buyerAnchor, hasBuyer := findAnchor(lines, "购买方")
	sellerAnchor, hasSeller := findAnchor(lines, "销售方")
	split := partySplit(buyerAnchor, hasBuyer, sellerAnchor, hasSeller, imageWidth)

	minY := 0.0
	if hasSeller {
		minY = sellerAnchor.MinY - 4
	}
	out := make([]Line, 0, len(lines))
	for _, line := range lines {
		if strings.Contains(line.Text, "购买方") || isDetailLine(line.Text) {
			continue
		}
		if hasSeller && line.MinY < minY {
			continue
		}
		if split > 0 && (line.MinX+line.MaxX)/2 < split {
			continue
		}
		out = append(out, line)
	}
	return out
}

func findAnchor(lines []Line, keyword string) (Line, bool) {
	for _, line := range lines {
		if strings.Contains(line.Text, keyword) {
			return line, true
		}
	}
	return Line{}, false
}

func isDetailLine(text string) bool {
	for _, keyword := range detailKeyword {
		if strings.Contains(text, keyword) {
			return true
		}
	}
	return false
}

func extractName(lines []Line) string {
	for _, line := range lines {
		if !containsAny(line.Text, nameLabels) && !nameLabelPrefix.MatchString(line.Text) {
			continue
		}
		raw := valueAfterLabels(line.Text, nameLabels)
		if raw == "" {
			raw = valueAfterColon(line.Text)
		}
		if raw == "" {
			raw = neighborText(lines, line)
		}
		if name := cleanName(raw); name != "" {
			return name
		}
	}
	return ""
}

// nameLabelPrefix 兜住「名称」被 OCR 认残的情况（真实照片出现过「名券：」）。
var nameLabelPrefix = regexp.MustCompile(`^\s*名\S{0,2}\s*[:：]`)

func valueAfterColon(text string) string {
	for _, sep := range []string{"：", ":"} {
		if idx := strings.Index(text, sep); idx >= 0 {
			return strings.TrimSpace(text[idx+len(sep):])
		}
	}
	return ""
}

func extractTaxNo(lines []Line) string {
	for _, line := range lines {
		if !containsAny(line.Text, taxLabels) {
			continue
		}
		raw := valueAfterLabels(line.Text, taxLabels)
		if pickTaxNo(raw) == "" {
			// 标签自身带斜杠时，valueAfterLabels 可能只切出分隔符或标签残余，这时仍要往旁边找值框
			raw = neighborText(lines, line)
		}
		if tax := pickTaxNo(raw); tax != "" {
			return tax
		}
	}
	return ""
}

// valueAfterLabels 取标签后面的值，并在下一个标签出现处截断（同一行可能挤了两项）。
func valueAfterLabels(text string, labels []string) string {
	for _, label := range labels {
		idx := strings.Index(text, label)
		if idx < 0 {
			continue
		}
		rest := strings.TrimLeft(text[idx+len(label):], " \t:：/")
		if cut := earliestIndex(rest, fieldLabels); cut >= 0 {
			rest = rest[:cut]
		}
		rest = strings.TrimSpace(rest)
		if rest != "" && !isLabelText(rest) {
			return rest
		}
	}
	return ""
}

func earliestIndex(text string, labels []string) int {
	best := -1
	for _, label := range labels {
		if idx := strings.Index(text, label); idx >= 0 && (best < 0 || idx < best) {
			best = idx
		}
	}
	return best
}

func cleanName(raw string) string {
	name := strings.TrimSpace(raw)
	name = strings.Trim(name, ":： ")
	if len([]rune(name)) < 2 {
		return ""
	}
	if isLabelText(name) {
		return ""
	}
	return name
}

func isLabelText(text string) bool {
	return containsAny(text, []string{"名称", "纳税人识别号", "统一社会信用代码", "税号", "购买方", "销售方"})
}

func pickTaxNo(raw string) string {
	cleaned := buyer.Normalize(raw)
	for _, match := range taxPattern.FindAllString(cleaned, -1) {
		return match
	}
	return ""
}

// neighborText 找标签右边同一行、或正下方的值框。OCR 经常把「名称」和值切成两个框。
func neighborText(lines []Line, anchor Line) string {
	anchorCenterY := (anchor.MinY + anchor.MaxY) / 2
	anchorCenterX := (anchor.MinX + anchor.MaxX) / 2
	height := math.Max(anchor.MaxY-anchor.MinY, 8)

	best := Line{}
	bestScore := math.Inf(1)
	for _, line := range lines {
		if sameLine(line, anchor) || isLabelText(line.Text) {
			continue
		}
		centerY := (line.MinY + line.MaxY) / 2
		centerX := (line.MinX + line.MaxX) / 2
		dy := math.Abs(centerY - anchorCenterY)
		if dy <= height*0.9 && centerX > anchorCenterX {
			score := dy*2 + (line.MinX-anchor.MaxX)*0.05
			if score < bestScore {
				best, bestScore = line, score
			}
		}
	}
	if bestScore < math.Inf(1) {
		return best.Text
	}

	for _, line := range lines {
		if sameLine(line, anchor) || isLabelText(line.Text) {
			continue
		}
		gap := line.MinY - anchor.MaxY
		if gap < -3 || gap > 120 {
			continue
		}
		dx := math.Abs(line.MinX - anchor.MinX)
		if dx > math.Max(120, anchor.MaxX-anchor.MinX) {
			continue
		}
		score := gap*2 + dx
		if score < bestScore {
			best, bestScore = line, score
		}
	}
	if bestScore < math.Inf(1) {
		return best.Text
	}
	return ""
}

func sameLine(a, b Line) bool {
	return a.Text == b.Text && a.MinX == b.MinX && a.MinY == b.MinY
}

func containsAny(text string, keywords []string) bool {
	for _, keyword := range keywords {
		if strings.Contains(text, keyword) {
			return true
		}
	}
	return false
}

func extractNumber(lines []Line) string {
	for _, line := range lines {
		if !strings.Contains(line.Text, "发票号码") {
			continue
		}
		raw := valueAfterLabels(line.Text, numberLabels)
		if raw == "" {
			raw = neighborText(lines, line)
		}
		if value := findNumberWithLength(raw, 8, 20); value != "" {
			return value
		}
	}
	// 标签被漏识别时，独立的 20 位数字几乎只能是数电票号码（税号是字母数字混合）
	for _, line := range lines {
		if value := findNumberWithLength(line.Text, 20); value != "" {
			return value
		}
	}
	return ""
}

func extractCode(lines []Line) string {
	for _, line := range lines {
		if !strings.Contains(line.Text, "发票代码") {
			continue
		}
		raw := valueAfterLabels(line.Text, codeLabels)
		if raw == "" {
			raw = neighborText(lines, line)
		}
		if value := findNumberWithLength(raw, 10, 12); value != "" {
			return value
		}
	}
	return ""
}

func findNumberWithLength(text string, lengths ...int) string {
	for _, run := range digitRun.FindAllString(text, -1) {
		for _, length := range lengths {
			if len(run) == length {
				return run
			}
		}
	}
	return ""
}

func extractIssueDate(lines []Line) string {
	for _, line := range lines {
		if !strings.Contains(line.Text, "开票日期") {
			continue
		}
		raw := valueAfterLabels(line.Text, dateLabels)
		if raw == "" {
			raw = neighborText(lines, line)
		}
		if value := parseDateText(raw); value != "" {
			return value
		}
		if value := parseDateText(line.Text); value != "" {
			return value
		}
	}
	// OCR 偶尔把「开票日期」认残（如「开禁日期」）：标签只剩「日期」时按合法日期兜底
	for _, line := range lines {
		if !strings.Contains(line.Text, "日期") {
			continue
		}
		if value := parseDateText(line.Text); value != "" {
			return value
		}
		if value := parseDateText(neighborText(lines, line)); value != "" {
			return value
		}
	}
	return ""
}

func parseDateText(text string) string {
	match := datePattern.FindStringSubmatch(text)
	if len(match) != 4 {
		return ""
	}
	year, _ := strconv.Atoi(match[1])
	month, _ := strconv.Atoi(match[2])
	day, _ := strconv.Atoi(match[3])
	if year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31 {
		return ""
	}
	return fmt.Sprintf("%04d-%02d-%02d", year, month, day)
}

func extractTotal(lines []Line) string {
	// 优先「小写」行：价税合计大写那行没有阿拉伯数字金额，别抓成别处的数
	for _, line := range lines {
		if strings.Contains(line.Text, "小写") {
			if amount := lastAmount(line.Text); amount != "" {
				return amount
			}
		}
	}
	for _, line := range lines {
		if !strings.Contains(line.Text, "小写") {
			continue
		}
		if amount := lastAmount(neighborText(lines, line)); amount != "" {
			return amount
		}
	}
	for _, line := range lines {
		if strings.Contains(line.Text, "价税合计") {
			if amount := lastAmount(line.Text); amount != "" {
				return amount
			}
		}
	}
	for _, line := range lines {
		if !strings.Contains(line.Text, "价税合计") {
			continue
		}
		if amount := lastAmount(neighborText(lines, line)); amount != "" {
			return amount
		}
	}
	return ""
}

func lastAmount(text string) string {
	matches := moneyPattern.FindAllStringSubmatch(text, -1)
	if len(matches) == 0 {
		return ""
	}
	return normalizeAmount(matches[len(matches)-1][1])
}

func extractKind(lines []Line, number string) string {
	for _, line := range lines {
		text := line.Text
		switch {
		case strings.Contains(text, "数电票"):
			return "数电票"
		case strings.Contains(text, "增值税电子专用发票"):
			return "增值税电子专用发票"
		case strings.Contains(text, "增值税电子普通发票"):
			return "增值税电子普通发票"
		case strings.Contains(text, "专用发票"):
			return "专用发票"
		case strings.Contains(text, "普通发票"):
			return "普通发票"
		}
	}
	if len(number) == 20 {
		return "数电票"
	}
	return ""
}
