import { flatLabel, parseDiagram } from "@betterbeaver/schema";
import { useMemo, useState } from "react";
import { DiagramView, FlowPicture } from "./DiagramView";
import { layoutFlow } from "./diagramLayout";
import { t } from "../i18n";

/**
 * A diagram in a note (plan 0029 §6). A box with something to say about it
 * (`%% box: text`) can be tapped, and says it underneath.
 *
 * Only a draft can hold a diagram that does not parse (validator class (ai)):
 * its author gets the parser's message, a reader of the draft the source.
 */
export function NoteDiagram({
  source,
  editing = false,
}: {
  source: string;
  editing?: boolean;
}) {
  const parsed = useMemo(() => {
    const result = parseDiagram(source);
    return "error" in result
      ? result
      : {
          diagram: result.diagram,
          layout:
            result.diagram.kind === "flow" ? layoutFlow(result.diagram) : null,
        };
  }, [source]);
  const [tapped, setTapped] = useState<string | null>(null);

  if ("error" in parsed) {
    return editing ? (
      <p className="status">{parsed.error}</p>
    ) : (
      <pre className="diagram-source">{source}</pre>
    );
  }
  const { diagram, layout } = parsed;
  if (
    diagram.kind !== "flow" ||
    layout === null ||
    !diagram.nodes.some((node) => diagram.about.has(node.id))
  ) {
    return <DiagramView diagram={diagram} />;
  }
  const node = diagram.nodes.find(({ id }) => id === tapped);
  const about = node === undefined ? undefined : diagram.about.get(node.id);
  return (
    <>
      <div className="diagram">
        <FlowPicture
          diagram={diagram}
          layout={layout}
          label={t("Diagram. Boxes can be tapped.")}
          states={
            new Map(about === undefined ? [] : [[tapped!, "selected" as const]])
          }
          tapBox={(id) => diagram.about.has(id)}
          onTap={(id) => setTapped(id === tapped ? null : id)}
        />
      </div>
      <p className="diagram-about" aria-live="polite">
        {about === undefined || node === undefined ? (
          <span className="status">{t("Tap a box to read about it.")}</span>
        ) : (
          <>
            <strong>{flatLabel(node.label)}:</strong> {about}
          </>
        )}
      </p>
    </>
  );
}
