import ClaudePanel from "../components/ClaudePanel";

/** Chat com o Claude Code numa aba (fora de uma nota). */
export default function ClaudePage() {
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col">
      <ClaudePanel />
    </div>
  );
}
