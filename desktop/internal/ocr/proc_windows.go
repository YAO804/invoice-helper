//go:build windows

package ocr

import (
	"os/exec"
	"syscall"
)

// hideWindow 让旁路 OCR 进程不弹控制台窗口：桌面端是托盘程序，不能识别一张弹一个黑框。
func hideWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: 0x08000000, // CREATE_NO_WINDOW
	}
}
