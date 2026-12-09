package vault

import (
	"bytes"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// MigrateWorkspace leva para o cofre as notas da versão em que cada ambiente
// tinha a própria pasta (workspaces/<ambiente>/notes e .notes-lab). Antes de
// mexer, copia tudo para backupDir. Notas de ambientes que não são o main
// ganham env: <nome>. Arquivos com o mesmo caminho no cofre ganham o nome do
// ambiente no fim ("Nota (geral).md") e os links/embeds das notas migradas são
// ajustados. Devolve quantos arquivos foram movidos.
func (v *Vault) MigrateWorkspace(envName string, isDefault bool, notesDir, metaDir, backupDir string) (int, error) {
	var list []string
	_ = filepath.WalkDir(notesDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if strings.Contains(d.Name(), ".tmp-") {
			return nil
		}
		rel, _ := filepath.Rel(notesDir, p)
		list = append(list, filepath.ToSlash(rel))
		return nil
	})
	if len(list) == 0 {
		return 0, nil
	}
	sort.Strings(list)

	// 1) backup
	if err := copyTree(notesDir, filepath.Join(backupDir, "notes")); err != nil {
		return 0, fmt.Errorf("backup das notas de %s: %w", envName, err)
	}
	if _, err := os.Stat(metaDir); err == nil {
		if err := copyTree(metaDir, filepath.Join(backupDir, MetaDir)); err != nil {
			return 0, fmt.Errorf("backup das saídas de %s: %w", envName, err)
		}
	}

	// 2) destino de cada arquivo (conflitos ganham o nome do ambiente)
	dest := map[string]string{}
	taken := map[string]bool{}
	skip := map[string]bool{} // igual ao que já está no cofre
	for _, rel := range list {
		dst := rel
		if _, err := os.Lstat(v.abs(dst)); err == nil {
			if !isMD(rel) && sameFile(filepath.Join(notesDir, filepath.FromSlash(rel)), v.abs(dst)) {
				skip[rel] = true
				continue
			}
			ext := path.Ext(rel)
			stem := strings.TrimSuffix(rel, ext)
			dst = fmt.Sprintf("%s (%s)%s", stem, envName, ext)
			for i := 2; ; i++ {
				if _, err := os.Lstat(v.abs(dst)); os.IsNotExist(err) && !taken[strings.ToLower(dst)] {
					break
				}
				dst = fmt.Sprintf("%s (%s %d)%s", stem, envName, i, ext)
			}
		}
		taken[strings.ToLower(dst)] = true
		dest[rel] = dst
	}

	// 3) arquivos comuns primeiro, depois as notas (com env: e links ajustados)
	moved := 0
	for _, rel := range list {
		src := filepath.Join(notesDir, filepath.FromSlash(rel))
		if skip[rel] {
			_ = os.Remove(src)
			continue
		}
		if isMD(rel) {
			continue
		}
		if err := moveFile(src, v.abs(dest[rel])); err != nil {
			return moved, fmt.Errorf("mover %s: %w", rel, err)
		}
		moved++
	}
	for _, rel := range list {
		if !isMD(rel) {
			continue
		}
		src := filepath.Join(notesDir, filepath.FromSlash(rel))
		raw, err := os.ReadFile(src)
		if err != nil {
			return moved, err
		}
		content := string(raw)
		for from, to := range dest {
			if from == to {
				continue
			}
			if isMD(from) {
				content = renameLinks(content, titleOf(from), titleOf(to))
			} else {
				content = strings.ReplaceAll(content, from, to)
			}
		}
		if !isDefault {
			p := parse(content, v.known)
			if p.env == "" {
				id := p.id
				if id == "" {
					id = newID(6)
				}
				content = serialize(id, envName, p.tags, p.front, p.blocks)
			}
		}
		if err := writeAtomic(v.abs(dest[rel]), []byte(content)); err != nil {
			return moved, fmt.Errorf("gravar %s: %w", dest[rel], err)
		}
		if err := os.Remove(src); err != nil {
			return moved, err
		}
		moved++
	}

	// 4) saídas e histórico de alterações (ids são únicos)
	for _, kind := range []string{"outputs", "changes"} {
		dir := filepath.Join(metaDir, kind)
		files, _ := os.ReadDir(dir)
		for _, f := range files {
			to := v.metaFile(kind, strings.TrimSuffix(f.Name(), ".json"))
			if _, err := os.Stat(to); err == nil {
				continue
			}
			_ = moveFile(filepath.Join(dir, f.Name()), to)
		}
	}

	// 5) pastas que ficaram vazias (a pasta notes fica: é o ponto de montagem do cofre)
	removeEmptyDirs(notesDir)
	v.rescan()
	return moved, nil
}

// renameLinks troca [[velho]] por [[novo]] (mantendo #seção e |apelido).
func renameLinks(content, oldTitle, newTitle string) string {
	re := regexp.MustCompile(`(?i)\[\[\s*` + regexp.QuoteMeta(oldTitle) + `\s*((?:#[^\[\]|\n]*)?(?:\|[^\[\]\n]*)?)\]\]`)
	return re.ReplaceAllString(content, "[["+strings.ReplaceAll(newTitle, "$", "$$")+"$1]]")
}

func sameFile(a, b string) bool {
	fa, err := os.ReadFile(a)
	if err != nil {
		return false
	}
	fb, err := os.ReadFile(b)
	if err != nil {
		return false
	}
	return bytes.Equal(fa, fb)
}

// copyTree copia uma árvore de diretórios (arquivos comuns e links).
func copyTree(src, dst string) error {
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		to := filepath.Join(dst, rel)
		switch {
		case d.IsDir():
			return os.MkdirAll(to, 0o755)
		case d.Type()&fs.ModeSymlink != 0:
			target, err := os.Readlink(p)
			if err != nil {
				return err
			}
			return os.Symlink(target, to)
		case d.Type().IsRegular():
			in, err := os.Open(p)
			if err != nil {
				return err
			}
			defer in.Close()
			out, err := os.Create(to)
			if err != nil {
				return err
			}
			if _, err := io.Copy(out, in); err != nil {
				out.Close()
				return err
			}
			return out.Close()
		}
		return nil
	})
}

func removeEmptyDirs(root string) {
	var dirs []string
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err == nil && d.IsDir() && p != root {
			dirs = append(dirs, p)
		}
		return nil
	})
	for i := len(dirs) - 1; i >= 0; i-- {
		_ = os.Remove(dirs[i]) // só apaga se estiver vazia
	}
}

// oldAttachLink acha links/embeds para a pasta antiga: ![[attachments/…]],
// [[attachments/…]] e (attachments/…) em links markdown.
var oldAttachLink = regexp.MustCompile(`(\[\[\s*|\]\(<?)` + OldAttach + `/`)

// RenameAssetsDir troca a pasta de anexos "attachments" por "assets": move os
// arquivos e reescreve os links das notas. Antes, copia as notas que vão mudar
// para backupDir. Arquivos que já existem em assets com outro conteúdo ganham
// " (attachments)" no nome. Devolve quantos arquivos foram movidos.
func (v *Vault) RenameAssetsDir(backupDir string) (int, error) {
	oldDir := v.abs(OldAttach)
	if st, err := os.Stat(oldDir); err != nil || !st.IsDir() {
		return 0, nil
	}
	newDir := v.abs(Attach)
	renamed := map[string]string{} // conflitos: "attachments/x.png" -> "assets/x (attachments).png"
	moved := 0
	err := filepath.WalkDir(oldDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		rel, _ := filepath.Rel(oldDir, p)
		rel = filepath.ToSlash(rel)
		dest := filepath.Join(newDir, filepath.FromSlash(rel))
		if _, err := os.Stat(dest); err == nil {
			if sameFile(p, dest) {
				return os.Remove(p)
			}
			ext := path.Ext(rel)
			alt := strings.TrimSuffix(rel, ext) + " (" + OldAttach + ")" + ext
			dest = filepath.Join(newDir, filepath.FromSlash(alt))
			renamed[OldAttach+"/"+rel] = Attach + "/" + alt
		}
		if err := os.MkdirAll(filepath.Dir(dest), 0o775); err != nil {
			return err
		}
		if err := os.Rename(p, dest); err != nil {
			return err
		}
		moved++
		return nil
	})
	if err != nil {
		return moved, fmt.Errorf("mover %s para %s: %w", OldAttach, Attach, err)
	}
	removeEmptyDirs(oldDir)
	_ = os.Remove(oldDir)

	// links nas notas
	var mds []string
	_ = filepath.WalkDir(v.root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if p != v.root && skipDir(p, d.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		if isMD(d.Name()) {
			mds = append(mds, p)
		}
		return nil
	})
	for _, p := range mds {
		data, err := os.ReadFile(p)
		if err != nil || !bytes.Contains(data, []byte(OldAttach+"/")) {
			continue
		}
		content := string(data)
		for from, to := range renamed {
			content = strings.ReplaceAll(content, from, to)
		}
		content = oldAttachLink.ReplaceAllString(content, "${1}"+Attach+"/")
		if content == string(data) {
			continue
		}
		if backupDir != "" {
			rel, _ := filepath.Rel(v.root, p)
			b := filepath.Join(backupDir, rel)
			if err := os.MkdirAll(filepath.Dir(b), 0o775); err == nil {
				_ = os.WriteFile(b, data, 0o664)
			}
		}
		if err := writeAtomic(p, []byte(content)); err != nil {
			return moved, fmt.Errorf("atualizar links em %s: %w", p, err)
		}
	}
	v.rescan()
	return moved, nil
}
