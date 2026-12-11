package labsrv

// Service expõe o endereço do servidor local ao frontend.
type Service struct{ s *Server }

func NewService(s *Server) *Service { return &Service{s: s} }

// Base devolve "http://127.0.0.1:<porta>/<token>".
func (x *Service) Base() string { return x.s.Base() }
