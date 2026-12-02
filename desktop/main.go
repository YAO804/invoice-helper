package main

import (
	"errors"
	"log"
	"os"

	"invoice-helper/desktop/internal/config"
	"invoice-helper/desktop/internal/instance"
)

func main() {
	cfg := config.Load()

	// 日志要在任何可能失败的动作之前就位：下面每一步失败都只会写日志 + 弹框。
	closeLog := setupLogging(cfg.DataDir)
	defer closeLog()
	log.Printf("攒票小匣启动：数据目录 %s", cfg.DataDir)

	lock, err := instance.Acquire(cfg.DataDir)
	if err != nil {
		if errors.Is(err, instance.ErrAlreadyRunning) {
			// 托盘形态下再点一次图标不该报错，把已经开着的界面调出来就够了。
			log.Print("已有实例在运行，打开现有界面")
			openURL(consoleURL(cfg.Addr))
			return
		}
		fail(err)
	}
	defer lock.Release()

	desktop, err := newApp(cfg)
	if err != nil {
		fail(err)
	}
	if err := desktop.start(); err != nil {
		fail(err)
	}

	runTray(desktop) // 阻塞到用户选「退出」

	desktop.shutdown()
	log.Print("攒票小匣已退出")
}

// fail 把原因同时写给日志和用户。
// GUI 进程没有控制台，只写日志等于用户看到的是"双击没反应"。
func fail(err error) {
	log.Printf("启动失败: %v", err)
	notifyUser("攒票小匣启动失败：\n\n" + err.Error())
	os.Exit(1)
}
