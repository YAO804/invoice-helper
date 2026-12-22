package api

import (
	"bytes"
	"errors"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"invoice-helper/desktop/internal/ocr"
)

// ocrLine 造一条 OCR 文字行：x,y 为左上角，行高 20、每字宽 14。
func ocrLine(text string, x, y float64) ocr.Line {
	return ocr.Line{Text: text, Score: 0.95, MinX: x, MinY: y, MaxX: x + float64(len([]rune(text)))*14, MaxY: y + 20}
}

func invoiceLinesForAPI() []ocr.Line {
	return []ocr.Line{
		ocrLine("电子发票（普通发票）", 420, 40),
		ocrLine("发票号码：26932000001877489821", 760, 80),
		ocrLine("开票日期：2026年11月10日", 760, 110),
		ocrLine("购买方信息", 80, 150),
		ocrLine("名称：深圳市甲有限公司", 100, 190),
		ocrLine("统一社会信用代码/纳税人识别号：91440300MA5TEST001", 100, 225),
		ocrLine("销售方信息", 760, 150),
		ocrLine("名称：别的公司", 780, 190),
		ocrLine("纳税人识别号：91440300MA5TEST009", 780, 225),
		ocrLine("项目名称：*餐饮服务*餐费", 100, 330),
		ocrLine("价税合计（大写） 壹万零伍佰元整 （小写）¥10500.00", 100, 420),
	}
}

func uploadOCR(t *testing.T, handler http.Handler, name string, content string) *httptest.ResponseRecorder {
	t.Helper()
	body, contentType := uploadBody(t, name, content)
	return request(t, handler, http.MethodPost, "/api/ocr/invoice", body, contentType)
}

type ocrUploadResponse struct {
	JobID     string `json:"job_id"`
	Name      string `json:"name"`
	Duplicate bool   `json:"duplicate"`
}

func pollOCRJob(t *testing.T, handler http.Handler, id string) ocr.JobResult {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		rec := request(t, handler, http.MethodGet, "/api/ocr/jobs?ids="+id, nil, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("查询识别任务状态码错误: %d, body=%s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Jobs []ocr.JobResult `json:"jobs"`
		}
		decodeJSON(t, rec, &resp)
		if len(resp.Jobs) != 1 || resp.Jobs[0].ID != id {
			t.Fatalf("返回任务不对: %s", rec.Body.String())
		}
		job := resp.Jobs[0]
		if job.Status == ocr.StatusDone || job.Status == ocr.StatusFailed {
			return job
		}
		if time.Now().After(deadline) {
			t.Fatalf("任务 %s 在 3 秒内未进入终态: %+v", id, job)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestOCRUploadAndJobsFlow(t *testing.T) {
	handler, _ := buildHandlerWithOCR(t, t.TempDir(), &stubOCREngine{lines: invoiceLinesForAPI()})
	putBuyer(t, handler, "深圳市甲有限公司", "91440300MA5TEST001")

	rec := uploadOCR(t, handler, "invoice.jpg", "fake-image-bytes-1")
	if rec.Code != http.StatusAccepted {
		t.Fatalf("上传应返回 202，实际 %d, body=%s", rec.Code, rec.Body.String())
	}
	var upload ocrUploadResponse
	decodeJSON(t, rec, &upload)
	if !strings.HasPrefix(upload.JobID, "ocr-") || upload.Name == "" {
		t.Fatalf("上传响应缺少 job_id/name: %+v", upload)
	}
	if upload.Duplicate {
		t.Fatalf("新照片不应标重复: %+v", upload)
	}

	job := pollOCRJob(t, handler, upload.JobID)
	if job.Status != ocr.StatusDone {
		t.Fatalf("识别任务应成功: %+v", job)
	}
	if job.Fields.Number != "26932000001877489821" || job.Fields.Total != "10500.00" || job.Fields.IssueDate != "2026-11-10" {
		t.Fatalf("号码/金额/日期错误: %+v", job.Fields)
	}
	if job.Fields.BuyerName != "深圳市甲有限公司" || job.Fields.BuyerTaxNo != "91440300MA5TEST001" {
		t.Fatalf("购买方抬头/税号错误: %+v", job.Fields)
	}
	if job.Sources.BuyerName != ocr.SourceOCR || job.Sources.Number != ocr.SourceOCR {
		t.Fatalf("字段来源标记错误: %+v", job.Sources)
	}
	if job.BuyerMismatch {
		t.Fatalf("与当前基准一致不应标抬头不符: %+v", job)
	}
	if job.Error != "" {
		t.Fatalf("成功任务不应带 error: %q", job.Error)
	}

	// 改基准后新拍的照片要按最新基准判不符
	putBuyer(t, handler, "另一家公司", "91440300MA5TEST009")
	rec = uploadOCR(t, handler, "invoice2.jpg", "fake-image-bytes-2")
	if rec.Code != http.StatusAccepted {
		t.Fatalf("第二次上传应返回 202，实际 %d, body=%s", rec.Code, rec.Body.String())
	}
	upload = ocrUploadResponse{}
	decodeJSON(t, rec, &upload)
	job = pollOCRJob(t, handler, upload.JobID)
	if job.Status != ocr.StatusDone || !job.BuyerMismatch {
		t.Fatalf("改基准后应判抬头不符: %+v", job)
	}

	// 相同内容再传一次要标重复，但照常建识别任务
	rec = uploadOCR(t, handler, "invoice2-again.jpg", "fake-image-bytes-2")
	if rec.Code != http.StatusAccepted {
		t.Fatalf("重复照片仍应接受上传: %d, body=%s", rec.Code, rec.Body.String())
	}
	upload = ocrUploadResponse{}
	decodeJSON(t, rec, &upload)
	if !upload.Duplicate {
		t.Fatalf("同内容照片应标重复: %+v", upload)
	}
}

func TestOCRDuplicatePhotoDoesNotLogAnotherEvent(t *testing.T) {
	handler, _ := buildHandlerWithOCR(t, t.TempDir(), &stubOCREngine{lines: invoiceLinesForAPI()})

	first := uploadOCR(t, handler, "first.jpg", "same-photo-bytes")
	if first.Code != http.StatusAccepted {
		t.Fatalf("首次拍照上传应返回 202，实际 %d", first.Code)
	}
	firstResp := ocrUploadResponse{}
	decodeJSON(t, first, &firstResp)

	again := uploadOCR(t, handler, "again.jpg", "same-photo-bytes")
	if again.Code != http.StatusAccepted {
		t.Fatalf("重复照片仍应接受并建任务: %d", again.Code)
	}
	againResp := ocrUploadResponse{}
	decodeJSON(t, again, &againResp)
	if !againResp.Duplicate || againResp.JobID == "" {
		t.Fatalf("重传应标重复且照常建任务: %+v", againResp)
	}

	pollOCRJob(t, handler, firstResp.JobID)
	pollOCRJob(t, handler, againResp.JobID)
	if count := uploadEventCount(t, handler); count != 1 {
		t.Fatalf("重试识别重传同一张照片不应再记事件，实际 %d 条", count)
	}
}

func TestOCRUploadMissingFileReturns400(t *testing.T) {
	handler, _ := buildHandlerWithOCR(t, t.TempDir(), &stubOCREngine{})
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	if err := writer.WriteField("device_id", "phone-x"); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	rec := request(t, handler, http.MethodPost, "/api/ocr/invoice", &buf, writer.FormDataContentType())
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("缺 file 字段应返回 400，实际 %d, body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "file") {
		t.Fatalf("错误信息应提到 file 字段: %s", rec.Body.String())
	}
}

func TestOCRJobFailsWhenEngineErrors(t *testing.T) {
	handler, _ := buildHandlerWithOCR(t, t.TempDir(), &stubOCREngine{err: errors.New("模型未启动")})
	rec := uploadOCR(t, handler, "invoice.jpg", "fake-image-bytes")
	if rec.Code != http.StatusAccepted {
		t.Fatalf("上传失败不能同步报错，应异步失败: %d, body=%s", rec.Code, rec.Body.String())
	}
	var upload ocrUploadResponse
	decodeJSON(t, rec, &upload)
	job := pollOCRJob(t, handler, upload.JobID)
	if job.Status != ocr.StatusFailed {
		t.Fatalf("引擎失败且无二维码应判失败: %+v", job)
	}
	if !strings.Contains(job.Error, "识别失败") || !strings.Contains(job.Error, "模型未启动") {
		t.Fatalf("失败原因不对: %q", job.Error)
	}
}

func TestOCRJobsUnknownAndLimit(t *testing.T) {
	handler, _ := buildHandlerWithOCR(t, t.TempDir(), &stubOCREngine{})

	rec := request(t, handler, http.MethodGet, "/api/ocr/jobs?ids=ghost-id", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("查询任务状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Jobs []ocr.JobResult `json:"jobs"`
	}
	decodeJSON(t, rec, &resp)
	if len(resp.Jobs) != 1 || resp.Jobs[0].ID != "ghost-id" || resp.Jobs[0].Status != ocr.StatusFailed {
		t.Fatalf("不存在的任务应返回 failed: %+v", resp.Jobs)
	}
	if !strings.Contains(resp.Jobs[0].Error, "任务不存在") {
		t.Fatalf("失败原因不对: %q", resp.Jobs[0].Error)
	}

	// 空 ids 要返回空数组，不能是 null
	rec = request(t, handler, http.MethodGet, "/api/ocr/jobs?ids=,", nil, "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"jobs":[]`) {
		t.Fatalf("空 ids 应返回空数组: %d, body=%s", rec.Code, rec.Body.String())
	}

	// 一次最多处理 50 个 id
	ids := make([]string, 0, 60)
	for i := 0; i < 60; i++ {
		ids = append(ids, fmt.Sprintf("id-%d", i))
	}
	rec = request(t, handler, http.MethodGet, "/api/ocr/jobs?ids="+strings.Join(ids, ","), nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("批量查询状态码错误: %d", rec.Code)
	}
	resp.Jobs = nil
	decodeJSON(t, rec, &resp)
	if len(resp.Jobs) != maxOCRJobIDs {
		t.Fatalf("超过上限应截断到 %d 个，实际 %d", maxOCRJobIDs, len(resp.Jobs))
	}
}

func TestOCREndpointsRequirePIN(t *testing.T) {
	handler, _ := buildHandlerWithOCR(t, t.TempDir(), &stubOCREngine{})
	cases := []struct {
		method string
		path   string
	}{
		{http.MethodPost, "/api/ocr/invoice"},
		{http.MethodGet, "/api/ocr/jobs?ids=x"},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(tc.method, tc.path, nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code == http.StatusOK || rec.Code == http.StatusAccepted || rec.Code == http.StatusBadRequest {
			t.Fatalf("%s %s 未带 PIN 应被拒绝，实际 %d, body=%s", tc.method, tc.path, rec.Code, rec.Body.String())
		}
	}
}
