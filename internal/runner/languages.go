// Package runner executa blocos de código dentro dos ambientes.
package runner

// Language descreve como rodar um arquivo de código. Run é um trecho de sh em que
// "$f" é o caminho do arquivo com o código do bloco.
type Language struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Ext      string `json:"ext"`
	Run      string `json:"-"`
	Requires string `json:"requires"` // comando que precisa existir no ambiente
	Stateful bool   `json:"stateful"` // mantém estado entre blocos (kernel)
}

var languages = []Language{
	{ID: "bash", Name: "Bash", Ext: "sh", Run: `bash "$f"`, Requires: "bash"},
	{ID: "sh", Name: "sh (POSIX)", Ext: "sh", Run: `sh "$f"`, Requires: "sh"},
	{ID: "python", Name: "Python", Ext: "py", Requires: "python3", Stateful: true},
	{ID: "python-script", Name: "Python (script isolado)", Ext: "py", Run: `python3 -u "$f"`, Requires: "python3"},
	{ID: "javascript", Name: "JavaScript (Node)", Ext: "mjs", Run: `node "$f"`, Requires: "node"},
	{ID: "typescript", Name: "TypeScript", Ext: "ts",
		Run:      `if command -v tsx >/dev/null 2>&1; then tsx "$f"; else node --experimental-strip-types --no-warnings "$f"; fi`,
		Requires: "node"},
	{ID: "java", Name: "Java", Ext: "java", Run: `java "$f"`, Requires: "java"},
	{ID: "go", Name: "Go", Ext: "go", Run: `go run "$f"`, Requires: "go"},
	{ID: "c", Name: "C", Ext: "c", Run: `gcc -O0 -g -o "$f.out" "$f" -lm && "$f.out"`, Requires: "gcc"},
	{ID: "cpp", Name: "C++", Ext: "cpp", Run: `g++ -std=c++20 -O0 -g -o "$f.out" "$f" && "$f.out"`, Requires: "g++"},
	{ID: "rust", Name: "Rust", Ext: "rs", Run: `rustc -o "$f.out" "$f" && "$f.out"`, Requires: "rustc"},
	{ID: "ruby", Name: "Ruby", Ext: "rb", Run: `ruby "$f"`, Requires: "ruby"},
	{ID: "php", Name: "PHP", Ext: "php", Run: `php "$f"`, Requires: "php"},
	{ID: "lua", Name: "Lua", Ext: "lua", Run: `if command -v lua >/dev/null 2>&1; then lua "$f"; else lua5.4 "$f"; fi`, Requires: ""},
	{ID: "perl", Name: "Perl", Ext: "pl", Run: `perl "$f"`, Requires: "perl"},
	{ID: "sql", Name: "SQL (SQLite em ./lab.sqlite)", Ext: "sql", Run: `sqlite3 -header -column lab.sqlite < "$f"`, Requires: "sqlite3"},
	{ID: "kubernetes", Name: "Kubernetes YAML (kubectl apply)", Ext: "yaml", Run: `kubectl apply -f "$f"`, Requires: "kubectl"},
}

func findLanguage(id string) (Language, bool) {
	for _, l := range languages {
		if l.ID == id {
			return l, true
		}
	}
	return Language{}, false
}
