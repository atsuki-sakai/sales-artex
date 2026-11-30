//go:build darwin || dragonfly || freebsd || linux || netbsd || openbsd

package desk

import (
	"errors"
	"os"
	"syscall"
)

// Use a separate inode from the JSON file, which is replaced by rename.
func lockVisitFile(path string) (func(), error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	for {
		err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX)
		if !errors.Is(err, syscall.EINTR) {
			break
		}
	}
	if err != nil {
		f.Close()
		return nil, err
	}
	return func() { f.Close() }, nil
}
