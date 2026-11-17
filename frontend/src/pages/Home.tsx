import { Link } from "react-router";
import { Create } from "../../wailsjs/go/notes/Service";

function Home() {
  function createNote() {
    Create("tchau paizao de la massa");
  }

  return (
    <Link to="/note/1" className="">
      Nova nota(Ctrl+n)
    </Link>
  );
}

export default Home;
