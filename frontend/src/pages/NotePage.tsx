import { useParams } from "react-router";
import NoteEditor from "../components/NoteEditor";

export default function NotePage() {
  const { id = "" } = useParams();
  return <NoteEditor key={id} id={id} />;
}
