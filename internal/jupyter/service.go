package jupyter

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

type Service struct {
	jupyter *Server
}

func NewService(srv *Server) *Service {
	return &Service{jupyter: srv}
}

func (s *Service) Create(path string, cell []Cell) error {
	notebook := Notebook{
		NBFormat:      4,
		NBFormatMinor: 5,
		Metadata:      map[string]any{"kernelspec": map[string]any{"name": "python3", "display_name": "Python 3", "language": "python"}},
		Cells:         cell,
	}

	content, err := json.Marshal(notebook)
	if err != nil {
		return err
	}
	model := NoteJupyter{Type: TypeNotebook, Content: content}
	_, err = Request[struct{}](s.jupyter, "PUT", "/api/contents/"+path, model)
	return err
}

func (s *Service) StartSession(path string) error {
	type session struct {
		Id     string         `json:"id"`
		Name   string         `json:"name"`
		Path   string         `json:"path"`
		Type   string         `json:"type"`
		Kernel map[string]any `json:"kernel"`
	}

	sessionModel, err := Request[session](s.jupyter, "POST", "/api/sessions", map[string]any{"path": path, "type": "notebook", "kernel": map[string]any{"name": "python3"}})
	fmt.Printf("session return %+v", sessionModel)
	if err != nil {
		return err
	}
	return nil
}

func (s *Service) Websocket(kernelID string) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	url := strings.Replace(s.jupyter.URL, "http://", "ws://", 1) + "/api/kernels/" + kernelID + "/channels"
	c, _, err := websocket.Dial(ctx, url, &websocket.DialOptions{
		HTTPHeader: http.Header{
			"Authorization": []string{"token " + s.jupyter.Token},
		},
	})
	if err != nil {
		log.Fatal(err)
	}

	if err != nil {
		// ...
	}
	defer c.CloseNow()

	ce, _ := json.Marshal(map[string]any{
		"channel": "shell",
		"header": map[string]any{
			"msg_id":   "exec-001",
			"msg_type": "execute_request",
			"username": "rafael",
			"session":  "sessao-kulala",
			"version":  "5.3",
		},
		"parent_header": map[string]any{},
		"metadata":      map[string]any{},
		"content": map[string]any{
			"code":             "x = 10\nprint(x + 143534)",
			"silent":           false,
			"store_history":    true,
			"user_expressions": map[string]any{},
			"allow_stdin":      false,
			"stop_on_error":    true,
		},
	})
	err = wsjson.Write(ctx, c, ce)
	if err != nil {
		log.Fatal(err)
	}

	c.Close(websocket.StatusNormalClosure, "")
}
