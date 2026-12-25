package cards

import (
	"archive/zip"
	"crypto/sha1"
	"database/sql"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

// Formato .apkg (coleção do Anki 2.1 "legada", schema 11): um zip com
// collection.anki2 (SQLite) e media. É o formato que o genanki gera e que
// qualquer Anki recente importa.

// modelID fixo: reimportar usa o mesmo tipo de nota em vez de criar outro.
const modelID = 1735000000001

var (
	wikiRe      = regexp.MustCompile(`\[\[[^\]\n]+\]\]`)
	highlightRe = regexp.MustCompile(`==([^=\n]+)==`)
	tagCleanRe  = regexp.MustCompile(`[\s"]+`)
)

// ExportCard é um card já pronto para exportar.
type ExportCard struct {
	ID     string   `json:"id"`     // estável: vira o guid da nota no Anki (reimportar atualiza)
	Front  string   `json:"front"`  // Markdown
	Back   string   `json:"back"`   // Markdown
	Source string   `json:"source"` // título da nota de origem
	Tags   []string `json:"tags"`
}

const schema = `
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn);
CREATE INDEX ix_cards_usn on cards (usn);
CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid);
CREATE INDEX ix_cards_sched on cards (did, queue, due);
CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE INDEX ix_notes_csum on notes (csum);
`

const cardCSS = `.card {
  font-family: Inter, -apple-system, "Segoe UI", sans-serif;
  font-size: 20px;
  line-height: 1.5;
  text-align: left;
  color: #222;
  background: #fff;
  max-width: 640px;
  margin: 0 auto;
}
.nightMode.card { color: #dadada; background: #1c1c1c; }
code { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 0.9em; background: rgba(127,127,127,.15); padding: 1px 4px; border-radius: 4px; }
pre { background: rgba(127,127,127,.12); padding: 10px 12px; border-radius: 6px; overflow-x: auto; }
pre code { background: none; padding: 0; }
mark { background: #e0de7160; color: inherit; }
.fonte { margin-top: 18px; font-size: 13px; color: #888; }
`

// hashID dá um número estável (positivo, < 2^53) a partir de um texto.
func hashID(s string) int64 {
	h := sha1.Sum([]byte(s))
	return int64(binary.BigEndian.Uint64(h[:8]) >> 11)
}

// checksum é o csum do Anki: os primeiros 8 dígitos hexadecimais do sha1 do campo de ordenação.
func checksum(field string) int64 {
	h := sha1.Sum([]byte(stripHTML(field)))
	n, _ := strconv.ParseInt(hex.EncodeToString(h[:4]), 16, 64)
	return n
}

var htmlTagRe = regexp.MustCompile(`<[^>]*>`)

func stripHTML(s string) string { return strings.TrimSpace(htmlTagRe.ReplaceAllString(s, "")) }

// ankiTag deixa a tag no formato do Anki (sem espaços; "/" vira "::", a hierarquia do Anki).
func ankiTag(t string) string {
	t = strings.TrimPrefix(strings.TrimSpace(t), "#")
	t = tagCleanRe.ReplaceAllString(t, "_")
	return strings.ReplaceAll(t, "/", "::")
}

func modelJSON(now int64, did int64) map[string]any {
	field := func(name string, ord int) map[string]any {
		return map[string]any{"name": name, "ord": ord, "font": "Arial", "size": 20, "media": []any{}, "rtl": false, "sticky": false}
	}
	return map[string]any{
		"id": modelID, "name": "Notes Lab (pergunta e resposta)", "type": 0, "mod": now, "usn": -1, "sortf": 0, "did": did,
		"flds": []any{field("Pergunta", 0), field("Resposta", 1), field("Fonte", 2)},
		"tmpls": []any{map[string]any{
			"name": "Card 1", "ord": 0, "did": nil, "bqfmt": "", "bafmt": "", "bfont": "", "bsize": 0,
			"qfmt": "{{Pergunta}}",
			"afmt": "{{FrontSide}}\n\n<hr id=answer>\n\n{{Resposta}}\n\n{{#Fonte}}<div class=fonte>{{Fonte}}</div>{{/Fonte}}",
		}},
		"css": cardCSS, "latexPre": "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
		"latexPost": "\\end{document}", "latexsvg": false, "req": []any{[]any{0, "any", []any{0}}}, "tags": []any{}, "vers": []any{},
	}
}

func deckJSON(id int64, name string, now int64) map[string]any {
	return map[string]any{
		"id": id, "name": name, "desc": "", "mod": now, "usn": -1, "collapsed": false, "browserCollapsed": false,
		"conf": 1, "dyn": 0, "extendNew": 0, "extendRev": 0,
		"newToday": []any{0, 0}, "revToday": []any{0, 0}, "lrnToday": []any{0, 0}, "timeToday": []any{0, 0},
	}
}

var defaultDConf = map[string]any{
	"1": map[string]any{
		"id": 1, "name": "Default", "mod": 0, "usn": 0, "maxTaken": 60, "autoplay": true, "timer": 0, "replayq": true, "dyn": false,
		"new":   map[string]any{"bury": true, "delays": []any{1, 10}, "initialFactor": 2500, "ints": []any{1, 4, 7}, "order": 1, "perDay": 20, "separate": true},
		"lapse": map[string]any{"delays": []any{10}, "leechAction": 0, "leechFails": 8, "minInt": 1, "mult": 0},
		"rev":   map[string]any{"bury": true, "ease4": 1.3, "fuzz": 0.05, "ivlFct": 1, "maxIvl": 36500, "minSpace": 1, "perDay": 200},
	},
}

// WriteApkg grava o baralho em path (.apkg).
func WriteApkg(path, deck string, cards []ExportCard) error {
	if len(cards) == 0 {
		return fmt.Errorf("nenhum card para exportar")
	}
	tmp, err := os.MkdirTemp("", "notes-lab-anki-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	dbPath := filepath.Join(tmp, "collection.anki2")
	db, err := sql.Open("sqlite3", dbPath)
	if err != nil {
		return err
	}
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return err
	}
	now := time.Now()
	sec, ms := now.Unix(), now.UnixMilli()
	did := hashID("deck:" + deck)
	models, _ := json.Marshal(map[string]any{strconv.FormatInt(modelID, 10): modelJSON(sec, did)})
	decks, _ := json.Marshal(map[string]any{"1": deckJSON(1, "Default", sec), strconv.FormatInt(did, 10): deckJSON(did, deck, sec)})
	dconf, _ := json.Marshal(defaultDConf)
	conf, _ := json.Marshal(map[string]any{"activeDecks": []any{1}, "curDeck": 1, "newSpread": 0, "collapseTime": 1200, "timeLim": 0, "estTimes": true, "dueCounts": true, "curModel": nil, "nextPos": len(cards) + 1, "sortType": "noteFld", "sortBackwards": false, "addToCur": true})
	if _, err := db.Exec(`INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')`, sec/86400*86400, ms, ms, string(conf), string(models), string(decks), string(dconf)); err != nil {
		db.Close()
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		db.Close()
		return err
	}
	seen := map[string]bool{}
	for i, c := range cards {
		guid := strings.TrimSpace(c.ID)
		if guid == "" {
			guid = fmt.Sprintf("nl-%x", sha1.Sum([]byte(c.Front)))
		}
		if seen[guid] {
			continue // o mesmo card duas vezes (ex.: nota em duas tags)
		}
		seen[guid] = true
		front, back := toHTML(c.Front), toHTML(c.Back)
		var tags []string
		for _, t := range c.Tags {
			if t = ankiTag(t); t != "" {
				tags = append(tags, t)
			}
		}
		tagStr := ""
		if len(tags) > 0 {
			tagStr = " " + strings.Join(tags, " ") + " "
		}
		nid := hashID("note:" + guid)
		flds := strings.Join([]string{front, back, htmlEscape(c.Source)}, "\x1f")
		if _, err := tx.Exec(`INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')`, nid, guid, modelID, sec, tagStr, flds, stripHTML(front), checksum(front)); err != nil {
			tx.Rollback()
			db.Close()
			return err
		}
		if _, err := tx.Exec(`INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')`, hashID("card:"+guid), nid, did, sec, i+1); err != nil {
			tx.Rollback()
			db.Close()
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		db.Close()
		return err
	}
	if err := db.Close(); err != nil {
		return err
	}
	return zipApkg(path, dbPath)
}

func htmlEscape(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
}

func zipApkg(path, dbPath string) error {
	tmpOut := path + ".tmp"
	f, err := os.Create(tmpOut)
	if err != nil {
		return err
	}
	zw := zip.NewWriter(f)
	add := func(name string, r io.Reader) error {
		w, err := zw.Create(name)
		if err != nil {
			return err
		}
		_, err = io.Copy(w, r)
		return err
	}
	db, err := os.Open(dbPath)
	if err == nil {
		err = add("collection.anki2", db)
		db.Close()
	}
	if err == nil {
		err = add("media", strings.NewReader("{}"))
	}
	if cerr := zw.Close(); err == nil {
		err = cerr
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(tmpOut)
		return err
	}
	return os.Rename(tmpOut, path)
}

// WriteText grava os cards num arquivo de texto que o Anki importa
// (Arquivo > Importar), com o baralho, o tipo de nota e as tags nos cabeçalhos.
func WriteText(path, deck string, cards []ExportCard) error {
	if len(cards) == 0 {
		return fmt.Errorf("nenhum card para exportar")
	}
	var b strings.Builder
	b.WriteString("#separator:tab\n#html:true\n#notetype:Basic\n#deck:" + deck + "\n#tags column:3\n#guid column:4\n")
	clean := func(s string) string { return strings.NewReplacer("\t", " ", "\n", " ", "\r", "").Replace(s) }
	for _, c := range cards {
		var tags []string
		for _, t := range c.Tags {
			if t = ankiTag(t); t != "" {
				tags = append(tags, t)
			}
		}
		back := toHTML(c.Back)
		if c.Source != "" {
			back += `<div style="margin-top:14px;font-size:13px;color:#888">` + htmlEscape(c.Source) + `</div>`
		}
		b.WriteString(clean(toHTML(c.Front)) + "\t" + clean(back) + "\t" + strings.Join(tags, " ") + "\t" + clean(c.ID) + "\n")
	}
	return os.WriteFile(path, []byte(b.String()), 0o644)
}
