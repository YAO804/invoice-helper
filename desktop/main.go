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
			// 再点一次图标不是错误：把已经开着的那个界面调出来就够了。
			// 开机自启（-background）撞上已有实例时什么也不做。
			if cfg.OpenOnStart {
				log.Print("已有实例在运行，打开现有界面")
				openURL(consoleURL(cfg.Addr))
			} else {
				log.Print("已有实例在运行，本次启动不做事")
			}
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

	// 双击图标要把界面摆到用户面前，否则他只会看到一个托盘图标，
	// 分不清是"启动成功"还是"没反应"。开机自启走 -background 跳过这一步。
	if cfg.OpenOnStart {
		log.Printf("打开台账界面: %s", desktop.consoleURL())
		openURL(desktop.consoleURL())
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
