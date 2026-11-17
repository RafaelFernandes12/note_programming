import { Link, useParams } from "react-router";

function Note() {
  const { id } = useParams();

  return (
    <div>
      <Link to="/">Voltar</Link>
      <p>Nota {id}</p>
    </div>
  );
}

export default Note;
