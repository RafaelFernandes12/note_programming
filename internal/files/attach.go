package files

import (
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"unicode"
)

// attachDir é onde ficam imagens e arquivos colados/arrastados nas notas
// (a mesma pasta dos desenhos), relativa à pasta de notas.
const attachDir = "assets"

// maxPaste limita o que chega pelo IPC (imagens coladas); arquivos arrastados
// são copiados direto do disco e não têm limite.
const maxPaste = 64 << 20

// SaveAttachment grava um arquivo colado (dados em base64) em
// /workspace/notes/assets e devolve o caminho relativo à pasta de notas
// (ex.: "assets/colado-20261229-153000.png"), usado em ![[...]].
func (s *Service) SaveAttachment(envID, name, dataB64 string) (string, error) {
	if len(dataB64) > maxPaste*4/3+4 {
		return "", errors.New("arquivo grande demais para colar; arraste-o ou use Importar")
	}
	data, err := base64.StdEncoding.DecodeString(dataB64)
	if err != nil {
		return "", fmt.Errorf("dados inválidos: %w", err)
	}
	dir, err := s.attachHostDir(envID)
	if err != nil {
		return "", err
	}
	dst, rel := uniqueIn(dir, attachName(name))
	if err := os.WriteFile(dst, data, 0o644); err != nil {
		return "", err
	}
	return rel, nil
}

// Attach copia arquivos do host (soltos na janela) para
// /workspace/notes/assets. Devolve os caminhos relativos à pasta de notas.
func (s *Service) Attach(envID string, paths []string) ([]string, error) {
	dir, err := s.attachHostDir(envID)
	if err != nil {
		return nil, err
	}
	out := []string{}
	for _, src := range paths {
		st, err := os.Stat(src)
		if err != nil {
			return out, err
		}
		if !st.Mode().IsRegular() {
			return out, fmt.Errorf("%s não é um arquivo", filepath.Base(src))
		}
		// já está nos anexos deste ambiente: só referencia
		if real, err := filepath.EvalSymlinks(src); err == nil {
			if rd, err := filepath.EvalSymlinks(dir); err == nil && filepath.Dir(real) == rd {
				out = append(out, attachDir+"/"+filepath.Base(real))
				continue
			}
		}
		dst, rel := uniqueIn(dir, attachName(filepath.Base(src)))
		if err := copyFile(src, dst); err != nil {
			return out, err
		}
		out = append(out, rel)
	}
	return out, nil
}

func (s *Service) attachHostDir(envID string) (string, error) {
	e, err := s.envs.Get(envID)
	if err != nil {
		return "", err
	}
	dir, ok := s.hostPath(e, mount+"/notes/"+attachDir)
	if !ok {
		return "", errors.New("pasta de anexos inválida")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	return dir, nil
}

// attachName limpa o nome para caber num ![[link]]: sem pastas, sem [ ] | # ^
// e sem caracteres de controle.
func attachName(name string) string {
	name = path.Base(strings.ReplaceAll(name, "\\", "/"))
	name = strings.Map(func(r rune) rune {
		switch {
		case strings.ContainsRune("[]|#^", r), unicode.IsControl(r):
			return '-'
		}
		return r
	}, name)
	name = strings.TrimSpace(strings.TrimLeft(name, "."))
	if name == "" || name == "/" {
		name = "arquivo"
	}
	return name
}

// uniqueIn escolhe um nome livre em dir ("foto.png", "foto 2.png"...).
func uniqueIn(dir, name string) (dst, rel string) {
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	for i := 1; ; i++ {
		n := name
		if i > 1 {
			n = fmt.Sprintf("%s %d%s", stem, i, ext)
		}
		dst = filepath.Join(dir, n)
		if _, err := os.Lstat(dst); os.IsNotExist(err) {
			return dst, attachDir + "/" + n
		}
	}
}
