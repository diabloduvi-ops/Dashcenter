import { useTranslation } from "../i18n/context";
import { Gamepad2 } from "lucide-react";
import type { EpicGamesOffer, EpicGamesPayload } from "../../shared/types";

const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function OfferCard({ game, active }: { game: EpicGamesOffer; active: boolean }) {
  const t = useTranslation();
  const end = new Date(game.endsAt);
  return (
    <a className="epic-game" href={game.storeUrl} target="_blank" rel="noreferrer">
      <span className="epic-game__art" aria-hidden="true">
        <Gamepad2 size={26} />
        {game.imageUrl ? (
          <img src={game.imageUrl} width="320" height="180" alt="" loading="lazy"
            referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.hidden = true; }} />
        ) : null}
      </span>
      <span className="epic-game__body">
        <span className={active ? "epic-game__now" : "epic-game__next"}>{active ? t("Free now") : t("Coming up")}</span>
        <strong>{game.title}</strong>
        {!active ? <small>{t("Starts")} <time dateTime={game.startsAt}>{date.format(new Date(game.startsAt))}</time></small> : null}
        <small>{t("Ends")} <time dateTime={game.endsAt} title={end.toLocaleString()}>{date.format(end)}</time></small>
      </span>
    </a>
  );
}

export function EpicGamesPanel({ payload, failed, compact }: {
  payload: EpicGamesPayload | null;
  failed: boolean;
  compact: boolean;
}) {
  const t = useTranslation();
  const now = Date.now();
  const current = payload?.current.filter((game) => Date.parse(game.endsAt) > now) ?? [];
  const upcoming = payload?.upcoming.filter((game) => Date.parse(game.startsAt) > now) ?? [];
  const empty = !current.length && !upcoming.length;
  const message = failed ? t("Epic Games unavailable. Retrying…") : !payload ? t("Checking Epic Games…") : t("No free offers in this region.");
  const summary = current.length === 1 ? current[0].title + " is free now" : current.length + " free now";
  if (compact || empty) {
    return (
      <div className={`service-plugin-summary ${failed ? "service-plugin-summary--error" : ""}`}>
        <Gamepad2 size={15} aria-hidden="true" />
        <span>{empty || failed ? message : summary + (upcoming.length ? " · " + upcoming.length + " upcoming" : "")}</span>
      </div>
    );
  }
  return (
    <section className="epic-games" aria-label={t("Epic Games Store offers")}>
      {failed ? <small role="status">{t("Showing the last available offers. Retrying…")}</small> : null}
      <div className="epic-games__grid">
        {current.map((game) => <OfferCard key={game.storeUrl + game.startsAt + game.title} game={game} active />)}
        {upcoming.map((game) => <OfferCard key={game.storeUrl + game.startsAt + game.title} game={game} active={false} />)}
      </div>
    </section>
  );
}
