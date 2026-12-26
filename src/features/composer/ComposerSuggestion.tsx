import { use_t } from "../../i18n/index.ts";
import { layout_store } from "../../state/layout.ts";
import { suggestion_hint_store } from "../../state/suggestions.ts";
import { use_store } from "../../state/use-store.ts";
import "./ComposerSuggestion.css";

type ComposerSuggestionProps = { id: string; text: string; on_accept: () => void };

export const ComposerSuggestion = ({ id, text, on_accept }: ComposerSuggestionProps) => {
  const t = use_t();
  const touch = use_store(layout_store, (state) => state.touch);
  const hint = use_store(suggestion_hint_store, (shown) => shown);

  return (
    <div className="composer-suggestion">
      <span id={id} className="composer-suggestion-text">
        {text}
      </span>
      {(hint || touch) && (
        <button
          type="button"
          className="composer-suggestion-key"
          tabIndex={-1}
          aria-label={t("composer.suggestion_accept")}
          onPointerDown={(event) => event.preventDefault()}
          onClick={on_accept}
        >
          {t(touch ? "composer.suggestion_use" : "composer.suggestion_key")}
        </button>
      )}
    </div>
  );
};
