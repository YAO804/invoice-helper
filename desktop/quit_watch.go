package main

import (
	"log"
	"os"
	"path/filepath"
	"time"
)

// quitSignalName 是安装/卸载程序用来请正在运行的实例体面退出的暗号文件。
//
// 直接 taskkill /F 会把正在写的台账切成半截；写个文件让它自己收尾再退出，
// 顺序就由进程内的 shutdown 保证。安装程序那边靠"文件被删掉了"判断已经退出。
const quitSignalName = "quit.request"

// watchQuitSignal 每秒看一眼有没有退出请求，收到就调 quit 并返回。
func watchQuitSignal(dataDir string, quit func()) {
	path := filepath.Join(dataDir, quitSignalName)
	// 启动时先清掉上一轮可能残留的请求，否则刚起来就自己退了。
	_ = os.Remove(path)

	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for range ticker.C {
		if _, err := os.Stat(path); err != nil {
			continue
		}
		_ = os.Remove(path)
		log.Print("收到退出请求，正在关闭")
		quit()
		return
	}
}
