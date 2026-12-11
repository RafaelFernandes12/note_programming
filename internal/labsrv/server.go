// Package labsrv é um servidor HTTP local (127.0.0.1, porta aleatória, token
// secreto no caminho) para o que o webview não consegue buscar pelos bindings:
//
//   - /file/<ambiente>/<caminho>: arquivos do /workspace com suporte a Range
//     (vídeos com avanço/retrocesso, PDFs);
//   - /youtube?v=ID: página que embute o player do YouTube (o YouTube exige um
//     Referer http(s), que o esquema wails:// não manda);
//   - /vnc/<ambiente>: websocket ligado ao VNC da VM (a tela, via noVNC).
//
// O token impede que outros sites abertos no navegador acessem esses endereços.
package labsrv

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"html/template"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/websocket"

	"notes_lab/internal/env"
	"notes_lab/internal/files"
	"notes_lab/internal/store"
)

type Server struct {
	envs  *env.Manager
	token string
	base  string
}

// Start abre o servidor numa porta livre do loopback.
func Start(envs *env.Manager) (*Server, error) {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	s := &Server{envs: envs, token: hex.EncodeToString(b)}
	s.base = fmt.Sprintf("http://127.0.0.1:%d/%s", ln.Addr().(*net.TCPAddr).Port, s.token)
	mux := http.NewServeMux()
	p := "/" + s.token
	mux.HandleFunc(p+"/file/{env}/{path...}", s.file)
	mux.HandleFunc(p+"/youtube", s.youtube)
	mux.HandleFunc(p+"/youtube-info", s.youtubeInfo)
	mux.HandleFunc(p+"/vnc/{env}", s.vnc)
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := srv.Serve(ln); err != nil {
			log.Printf("labsrv: %v", err)
		}
	}()
	return s, nil
}

// Base é o endereço base (com o token), usado pelo frontend.
func (s *Server) Base() string { return s.base }

func (s *Server) env(w http.ResponseWriter, id string) *store.Environment {
	e, err := s.envs.Get(id)
	if err != nil {
		http.Error(w, "ambiente não encontrado", http.StatusNotFound)
		return nil
	}
	return e
}

func (s *Server) file(w http.ResponseWriter, r *http.Request) {
	e := s.env(w, r.PathValue("env"))
	if e == nil {
		return
	}
	p := "/" + r.PathValue("path")
	hp, ok := files.HostPath(s.envs.WorkspacePath(e), s.envs.VaultPath(), p)
	if !ok {
		http.Error(w, "só arquivos do /workspace podem ser abertos aqui", http.StatusForbidden)
		return
	}
	f, err := os.Open(hp)
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.Error(w, "não é um arquivo", http.StatusBadRequest)
		return
	}
	if ct := mime.TypeByExtension(strings.ToLower(filepath.Ext(hp))); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	w.Header().Set("Access-Control-Allow-Origin", "*") // pdf.js busca com fetch
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, path.Base(p), st.ModTime(), f)
}

var ytID = regexp.MustCompile(`^[A-Za-z0-9_-]{6,20}$`)

var ytPage = template.Must(template.New("yt").Parse(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%}</style></head>
<body><iframe src="https://www.youtube-nocookie.com/embed/{{.ID}}?autoplay=1&rel=0&modestbranding=1&start={{.Start}}"
 referrerpolicy="strict-origin-when-cross-origin"
 allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
 allowfullscreen></iframe></body></html>`))

func (s *Server) youtube(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("v")
	if !ytID.MatchString(id) {
		http.Error(w, "id de vídeo inválido", http.StatusBadRequest)
		return
	}
	start, _ := strconv.Atoi(r.URL.Query().Get("t"))
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_ = ytPage.Execute(w, map[string]any{"ID": id, "Start": max(start, 0)})
}

// youtubeInfo devolve o título do vídeo (oEmbed do YouTube), para o nome da aba.
func (s *Server) youtubeInfo(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("v")
	if !ytID.MatchString(id) {
		http.Error(w, "id inválido", http.StatusBadRequest)
		return
	}
	c := http.Client{Timeout: 8 * time.Second}
	res, err := c.Get("https://www.youtube.com/oembed?format=json&url=" + url.QueryEscape("https://www.youtube.com/watch?v="+id))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	defer res.Body.Close()
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(res.StatusCode)
	_, _ = io.Copy(w, io.LimitReader(res.Body, 64*1024))
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  64 * 1024,
	WriteBufferSize: 64 * 1024,
	Subprotocols:    []string{"binary"},
	CheckOrigin:     func(*http.Request) bool { return true }, // protegido pelo token
}

// vnc liga o websocket do noVNC ao socket unix do VNC da VM.
func (s *Server) vnc(w http.ResponseWriter, r *http.Request) {
	e := s.env(w, r.PathValue("env"))
	if e == nil {
		return
	}
	if e.Kind != store.KindVM {
		http.Error(w, "só VMs têm tela", http.StatusBadRequest)
		return
	}
	vnc, err := net.DialTimeout("unix", s.envs.VMs.VNCSocket(e), 3*time.Second)
	if err != nil {
		http.Error(w, "a tela da VM não está disponível (ligue a VM): "+err.Error(), http.StatusServiceUnavailable)
		return
	}
	ws, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		vnc.Close()
		return
	}
	go func() { // VNC → navegador
		defer ws.Close()
		buf := make([]byte, 64*1024)
		for {
			n, err := vnc.Read(buf)
			if n > 0 {
				if werr := ws.WriteMessage(websocket.BinaryMessage, buf[:n]); werr != nil {
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()
	defer vnc.Close()
	for { // navegador → VNC
		_, rd, err := ws.NextReader()
		if err != nil {
			return
		}
		if _, err := io.Copy(vnc, rd); err != nil {
			return
		}
	}
}
