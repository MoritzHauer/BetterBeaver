import { Icon } from "../components/icons";

export interface UnitContentsRow {
  key: string;
  /** A picture from `public/art/icons/`. */
  icon: string;
  title: string;
  /** What is on the page: its notes' titles, or a count. */
  detail: string;
  onOpen: () => void;
}

/** What a unit holds, on its first page (owner decision 2026-12-23): every
 * page of the trail by name, each one tap away. The dots above say how many
 * pages there are, but not what is on them. */
export function UnitContents({ rows }: { rows: readonly UnitContentsRow[] }) {
  return (
    <ul className="rows unit-contents">
      {rows.map(({ key, icon, title, detail, onOpen }) => (
        <li key={key} className="row">
          <button type="button" className="plain row-main" onClick={onOpen}>
            <img
              className="row-icon"
              src={`${import.meta.env.BASE_URL}art/icons/${icon}.png`}
              alt=""
            />
            <span className="row-text">
              <strong>{title}</strong>
              {detail !== "" && <span className="status">{detail}</span>}
            </span>
            <Icon name="next" />
          </button>
        </li>
      ))}
    </ul>
  );
}
