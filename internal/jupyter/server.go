package jupyter

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
)

type Server struct {
	cmd   *exec.Cmd
	URL   string
	Token string
}

func Start(port int64) (*Server, error) {
	b := make([]byte, 24)
	rand.Read(b)
	token := hex.EncodeToString(b)
	fmt.Printf("token gigante %s\n", token)

	previousPort := exec.Command("lsof", "-i", fmt.Sprintf(":%d", port), "-t")
	previousPortOut, _ := previousPort.Output()
	// if err != nil {
	// 	log.Fatal(err)
	// }
	if len(previousPortOut) > 0 {

		a, _ := strconv.Atoi(strings.Fields(string(previousPortOut))[0])

		syscall.Kill(a, syscall.SIGTERM)
		previousPort.Wait()
	}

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

func Request[T any](s *Server, method, path string, in any) (T, error) {
	var out T
	var body io.Reader
	if in != nil {
		payload, err := json.Marshal(in)
		if err != nil {
			return out, err
		} else {
			body = bytes.NewReader(payload)
		}
	}
	req, err := http.NewRequest(method, s.URL+path, body)
	if err != nil {
		return out, err
	}
	req.Header.Add("Authorization", fmt.Sprintf("token %s", s.Token))
	req.Header.Add("Content-Type", "application/json")

	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return out, err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)

	if res.StatusCode >= 400 {
		msg, _ := io.ReadAll(res.Body)
		return out, fmt.Errorf("jupyter %s %s: %d %s", method, path, res.StatusCode, msg)
	}
	if len(data) == 0 {
		return out, nil
	}
	return out, json.Unmarshal(data, &out)
}
