package api

import (
	"net/http"

	"invoice-helper/desktop/internal/files"
)

const uploadOverhead = 1 << 20

func (d *deps) uploadFile(w http.ResponseWriter, r *http.Request) {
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

	deviceID := r.FormValue("device_id")
	record, err := d.store.SaveUpload(header.Filename, file, header.Size, r.FormValue("source"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "保存失败: "+err.Error())
		return
	}

	// 同一文件重传（如小程序重试识别）会按内容判重、不新增文件，也不该再记一条「收到文件」事件
	if !record.Duplicate {
		_ = d.registry.MarkUpload(deviceID, record.Name, record.Size)
	}

	status := http.StatusCreated
	if record.Duplicate {
		status = http.StatusOK
	}
	writeJSON(w, status, record)
}
