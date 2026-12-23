import type {
  SourceFile,
  SourceLicence,
  SourcePassage,
} from "@betterbeaver/engine";
import { t } from "../i18n";
import { Sheet } from "./Sheet";

export const LICENCE_NAMES: Record<SourceLicence, string> = {
  protected: t("Protected"),
  own: t("Your own text"),
  free: t("Free to use"),
  cc: t("Creative Commons with conditions"),
  permission: t("With permission"),
};

const paragraphs = (passage: SourcePassage | undefined): string[] =>
  passage?.text.split("\n") ?? [];

/** The part of a file that an answer names, with a bit of what stands around
 * it. Plain text always: a picture in it would be loaded from somewhere. */
export function SourceSheet({
  passage,
  passages,
  file,
  note,
  onClose,
}: {
  passage: SourcePassage;
  /** All of them, in the order of the file. */
  passages: readonly SourcePassage[];
  file: SourceFile;
  /** What the app won't do with this file here. */
  note: string | undefined;
  onClose: () => void;
}) {
  const at = passages.findIndex(({ id }) => id === passage.id);
  const near = (index: number): SourcePassage | undefined =>
    passages[index]?.fileId === passage.fileId &&
    passages[index]?.section === passage.section
      ? passages[index]
      : undefined;
  return (
    <Sheet label={file.title} onDismiss={onClose}>
      <h2>{file.title}</h2>
      <p className="status">
        {[
          ...(passage.section === ""
            ? []
            : [t("Section “{title}”", { title: passage.section })]),
          LICENCE_NAMES[file.licence],
        ].join(" · ")}
      </p>
      <div className="source-text">
        <p className="status">{paragraphs(near(at - 1)).at(-1)}</p>
        {paragraphs(passage).map((text, index) => (
          <p key={index}>
            <mark>{text}</mark>
          </p>
        ))}
        <p className="status">{paragraphs(near(at + 1))[0]}</p>
      </div>
      {file.credit !== "" && (
        <p>{t("Source: {credit}", { credit: file.credit })}</p>
      )}
      {note !== undefined && <p>{note}</p>}
      <div className="sheet-actions">
        <button onClick={onClose}>{t("Close")}</button>
      </div>
    </Sheet>
  );
}
