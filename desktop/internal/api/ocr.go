package api

import (
	"net/http"
	"strings"

	"invoice-helper/desktop/internal/files"
)

const maxOCRJobIDs = 50

// uploadOCRPhoto 接收小程序拍的一张发票照片。
//
// 照片照旧落进 incoming（原件留档、去重规则不变），随后建识别任务立刻返回 job_id：
// 小程序拍一张传一张，不等 OCR 出结果，继续拍下一张；识别状态靠 /api/ocr/jobs 轮询。
func (d *deps) uploadOCRPhoto(w http.ResponseWriter, r *http.Request) {
	limit := int64(files.MaxUploadBytes + uploadOverhead)
	r.Body = http.MaxBytesReader(w, r.Body, limit)

	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "multipart 解析失败: "+err.Error())
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "缺少 file 字段")
		return
	}
	defer file.Close()

	source := r.FormValue("source")
	if source == "" {
		source = "photo"
	}
	record, err := d.store.SaveUpload(header.Filename, file, header.Size, source)
	if err != nil {
		writeError(w, http.StatusBadRequest, "保存失败: "+err.Error())
		return
	}
	// 重试识别会重传同一张照片：文件已存在（duplicate）时只建新任务，不再记一次「收到文件」
	if !record.Duplicate {
		_ = d.registry.MarkUpload(r.FormValue("device_id"), record.Name, record.Size)
	}

	jobID, err := d.ocr.Submit(d.store.IncomingRecordPath(record))
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}

	writeJSON(w, http.StatusAccepted, map[string]any{
		"job_id":    jobID,
		"name":      record.Name,
		"duplicate": record.Duplicate,
	})
}

// listOCRJobs 批量查询识别任务，ids 用逗号分隔；手机一次带上所有在途的几张。
func (d *deps) listOCRJobs(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("ids")
	ids := make([]string, 0, 8)
	for _, part := range strings.Split(raw, ",") {
		if id := strings.TrimSpace(part); id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) > maxOCRJobIDs {
		ids = ids[:maxOCRJobIDs]
	}
	writeJSON(w, http.StatusOK, map[string]any{"jobs": d.ocr.Jobs(ids)})
}
