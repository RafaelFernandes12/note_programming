import { useState } from "react";
import { Create } from "../../wailsjs/go/notes/Service";
import { StartSession, Websocket } from "../../wailsjs/go/jupyter/Service";
import { jupyter } from "../../wailsjs/go/models";

function Home() {
  const [cells, setCells] = useState<jupyter.Cell[]>([]);

  return (
    <div className="flex flex-col gap-2">
      {cells.map((cell) => (
        <input
          key={cell.id}
          placeholder="digite seu codigo"
          value={cell.source}
          onChange={(e) =>
            setCells((prev) =>
              prev.map((c) =>
                c.id === cell.id ? { ...c, source: e.target.value } : c,
              ),
            )
          }
        />
      ))}
      <button
        onClick={() =>
          setCells((cell) => [
            ...cell,
            {
              id: crypto.randomUUID(),
              cell_type: "code",
              source: "",
              metadata: {},
            },
          ])
        }
        className=""
      >
        oi
      </button>
      <button onClick={() => Create("oi", cells)}>create cell</button>
      <button onClick={() => StartSession("exemplo")}>start session</button>
      <button onClick={() => Websocket("4e99d488-b611-4703-9e0e-35300ce9d817")}>
        webscoket
      </button>
    </div>
  );
}

export default Home;
