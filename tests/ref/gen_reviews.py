"""Reference reviews of the fixture games from the original Python stack.

Each reference game (tests/ref/gen_games.py) is reviewed from two seats by Miai Riichi Viewer's own review of a
recorded game, written as the payload its store keeps and as the page reads it. The TypeScript review of the same
events must agree.

    cd upstream/miai-riichi-viewer
    PYTHONPATH=. ../../.toolchain/pyref/bin/python ../../tests/ref/gen_reviews.py --fixtures ../../tests/fixtures
"""

from __future__ import annotations

import argparse
import gzip
import json
from pathlib import Path
import time

from mikiri import MikiriLibrary
from riichi_runtime.game.mikiri_model import MikiriModel
from riichi_runtime.game.review import review
from riichi_runtime.native_files import MIKIRI

from miai.riichi.model_packages import library_path
from miai.riichi.review_store import shown
from miai.riichi.reviews import review_payload
from miai.riichi.worker.stage_messages import recorded_game

MODES = {"A": "first", "B": "balanced", "C": "avoid_fourth", "H": "human"}


def main() -> None:
    parser = argparse.ArgumentParser(description = __doc__)
    parser.add_argument("--fixtures", type = Path, required = True)
    parser.add_argument("--models", type = Path, default = Path(__file__).resolve().parents[2] / "models")
    args = parser.parse_args()
    library = MikiriLibrary(library_path(dict(mikiri_library = MIKIRI)))
    models = {
        "4": MikiriModel.load(args.models / "riichi-4p-2613.safetensors", library = library, with_outcome = "available"),
        "4H": MikiriModel.load(args.models / "riichi-4p-H-2613.safetensors", library = library, with_outcome = "available"),
    }
    plans = [(0, "C"), (2, "A"), (1, "B"), (3, "H")]
    for index, path in enumerate(sorted(args.fixtures.glob("game*.json.gz"))):
        with gzip.open(path, "rt", encoding = "utf-8") as handle:
            record = json.load(handle)
        east = record["length"] == "east"
        game = recorded_game(record["names"], east, record["events"])
        for offset in (0, 2):
            seat, bot = plans[(index + offset) % len(plans)]
            model = models["4H" if bot == "H" else "4"]
            began = time.monotonic()
            reviewed = review(game, seat, model, bot = bot)
            if any(decision.reason is not None for decision in reviewed.decisions) or reviewed.issues:
                raise RuntimeError(f"{path.name} seat {seat}: the reference review left a decision unjudged.")
            payload = review_payload(game, seat, MODES[bot], reviewed, record["results"], bot_name = f"Miai {bot}",
                                     scoring = library.scoring(4, bot), miai_seats = [0, 1, 2, 3])
            out = args.fixtures / f"review{index:02d}_{seat}{bot}.json.gz"
            with gzip.open(out, "wt", encoding = "utf-8") as handle:
                json.dump(dict(game = path.name, seat = seat, bot = bot, mode = MODES[bot], payload = payload, shown = shown(payload)),
                          handle, ensure_ascii = False, separators = (",", ":"))
            print(f"{out.name}: {len(payload['decisions'])} decisions, {payload['summary']}, {time.monotonic() - began:.1f} s", flush = True)
    for model in models.values():
        model.close()


if __name__ == "__main__":
    main()
