package jupyter

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"syscall"
)

type Server struct {
	cmd   *exec.Cmd
	URL   string
	Token string
}

func Start() (*Server, error) {
	port := 8913
	b := make([]byte, 24)
	rand.Read(b)
	token := hex.EncodeToString(b)
	fmt.Print(token)
	cmd := exec.Command("jupyter/.venv/bin/jupyter", "server", "--no-browser", fmt.Sprintf("--port=%d", port), "--IdentityProvider.token="+token)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return &Server{
		cmd:   cmd,
		URL:   fmt.Sprintf("http://127.0.0.1:%d", port),
		Token: token,
	}, nil
}

func (s *Server) Stop() {
	s.cmd.Process.Signal(syscall.SIGTERM)
	s.cmd.Wait()
}

func (s *Server) Request(method, url string, body io.Reader) (string, error) {
	req, err := http.NewRequest(method, s.URL+url, body)
	if err != nil {
		return "", err
	}

	req.Header.Add("Authorization", "token "+s.Token)
	req.Header.Add("Content-Type", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	data, err := io.ReadAll(resp.Body)
	fmt.Print(string(data))

	return string(data), nil
}
