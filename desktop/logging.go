package main

import (
	"io"
	"log"
	"os"
	"path/filepath"
	"time"
)

// logKeepDays 是日志保留天数。日志只在出问题时有用，留两周够追。
const logKeepDays = 14

// setupLogging 让日志同时落到 stderr 和文件，返回收尾函数。
//
// 编译时加了 -H windowsgui，进程没有控制台，stderr 是个无效句柄；
// 托盘形态下用户只会说"双击没反应"，没有这个文件就没有任何线索。
// 写文件失败不能让程序起不来，所以退化成只写 stderr。
func setupLogging(dataDir string) func() {
	dir := filepath.Join(dataDir, "logs")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return func() {}
	}
	purgeOldLogs(dir)

	path := filepath.Join(dir, "app-"+time.Now().Format("2006-01-02")+".log")
	file, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return func() {}
	}

	// 文件在前：MultiWriter 遇到第一个写失败就返回，stderr 放前面的话
	// 无控制台时会直接短路，日志文件一个字都收不到。
	log.SetOutput(io.MultiWriter(file, os.Stderr))
	return func() { file.Close() }
}

func purgeOldLogs(dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	cutoff := time.Now().AddDate(0, 0, -logKeepDays)
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, err := entry.Info()
		if err != nil || info.ModTime().After(cutoff) {
			continue
		}
		_ = os.Remove(filepath.Join(dir, entry.Name()))
	}
}
