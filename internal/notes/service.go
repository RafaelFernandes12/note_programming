package notes

import (
	"database/sql"

	"notes_program/internal/jupyter"
)

type Service struct {
	db             *sql.DB
	jupyterService *jupyter.Service
}

func NewService(db *sql.DB, jsv *jupyter.Service) *Service {
	return &Service{db: db, jupyterService: jsv}
}

func (s *Service) Create(body string, cell []jupyter.Cell) (int64, error) {
	res, err := s.db.Exec("INSERT INTO notes (title, body) VALUES (?,?)", "Sem título", body)
	if err != nil {
		return 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}

	err = s.jupyterService.Create("exemplo", cell)
	if err != nil {
		return 0, err
	}

	return id, nil
}
