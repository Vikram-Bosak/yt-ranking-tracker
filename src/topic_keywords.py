"""Automatic topic classification and viral Shorts search-keyword generation."""

from __future__ import annotations

import re

TOPIC_RULES: list[tuple[str, tuple[str, ...], list[str]]] = [
    (
        "School Fails & Moments",
        ("school", "classroom", "teacher", "student", "homework", "exam", "college", "campus", "bus"),
        ["school funny moments", "classroom fails shorts", "school memes shorts"],
    ),
    (
        "Babies & Kids",
        ("baby", "babies", "toddler", "kid", "kids", "child", "children", "infant"),
        ["funny baby moments", "cute baby reaction shorts", "toddler viral clips"],
    ),
    (
        "Animals & Pets",
        ("dog", "dogs", "pug", "pugs", "puppy", "cat", "cats", "kitten", "pet", "pets", "animal", "lion", "bear", "monkey", "bird"),
        ["funny pets shorts", "cute animal moments", "viral pet clips"],
    ),
    (
        "Aura & Viral Trends",
        ("aura", "sigma", "rizz", "crowd", "popopo", "trend", "laura", "npc", "brainrot"),
        ["aura moments shorts", "viral trend shorts", "crowd reaction memes"],
    ),
    (
        "Construction & Engineering",
        ("construction", "building", "excavator", "crane", "concrete", "worker", "demolition", "bridge", "weld"),
        ["construction fails shorts", "heavy machinery clips", "crazy engineering shorts"],
    ),
    (
        "Cars & Driving",
        ("car", "cars", "truck", "bike", "motorcycle", "drift", "crash", "traffic", "driver", "parking", "road"),
        ["crazy driving shorts", "car fails compilation", "near miss driving clips"],
    ),
    (
        "Sports & Gym",
        ("gym", "strength", "workout", "football", "soccer", "basketball", "cricket", "boxing", "ufc", "mma", "taekwondo", "kungfu", "karate", "sport", "athlete"),
        ["crazy sports moments", "gym strength shorts", "unbelievable athletic clips"],
    ),
    (
        "Voice & Sound Memes",
        ("voice", "sound", "audio", "sing", "singing", "song", "music", "mic", "beatbox", "laugh"),
        ["iconic voice memes", "funny sound effect clips", "viral audio reaction shorts"],
    ),
    (
        "Food & Cooking",
        ("food", "cook", "cooking", "chef", "cake", "pizza", "kitchen", "eat", "eating", "restaurant"),
        ["crazy food shorts", "cooking fail clips", "viral kitchen moments"],
    ),
    (
        "Relationship & Family",
        ("mom", "dad", "mother", "father", "couple", "bf", "gf", "wife", "husband", "wedding", "love", "girlfriend", "boyfriend"),
        ["funny couple moments", "family prank shorts", "wholesome reaction clips"],
    ),
    (
        "Pranks & Comedy",
        ("prank", "comedy", "funny", "meme", "memes", "laugh", "troll", "joke", "reaction"),
        ["funny prank shorts", "viral comedy clips", "try not to laugh shorts"],
    ),
    (
        "Tattoo & Makeover Fails",
        ("tattoo", "haircut", "barber", "makeup", "nail", "salon"),
        ["tattoo fails shorts", "barber reaction clips", "makeover gone wrong shorts"],
    ),
]

STRIP_PREFIXES = (
    "ranking",
    "top",
    "best",
    "worst",
    "funniest",
    "funnest",
    "cutest",
    "craziest",
    "crazy",
    "wildest",
    "insane",
    "most",
    "epic",
    "viral",
    "unbelievable",
    "uncanny",
)


def strip_emojis_and_punct(text: str) -> str:
    """Remove emojis and extra symbols while keeping clean words."""
    ascii_ish = re.sub(r"[^\w\s&'-]", " ", text, flags=re.UNICODE)
    # Remove non-latin symbol noise if isolated, keep readable alphanumeric words
    cleaned = re.sub(r"\s+", " ", ascii_ish).strip()
    return cleaned


def extract_core_phrase(title: str) -> str:
    """Extract the core searchable topic phrase from a Ranking video title."""
    no_parens = re.sub(r"\([^)]*\)", "", title).strip()
    cleaned = strip_emojis_and_punct(no_parens)
    words = cleaned.split()

    while words and words[0].lower().strip(":-") in STRIP_PREFIXES:
        words.pop(0)
    while words and words[-1].lower() in {"moments", "clips", "videos", "shorts", "fails", "ever"}:
        words.pop()

    core = " ".join(words).strip()
    return core or cleaned


def classify_topic(title: str) -> str:
    """Classify a video title into a clean niche/topic category."""
    lower = title.lower()
    for topic_name, triggers, _ in TOPIC_RULES:
        if any(re.search(rf"\b{re.escape(t)}\b", lower) or t in lower for t in triggers):
            return topic_name
    return "Viral Moments & Fails"


def generate_search_keywords(title: str, topic: str | None = None) -> str:
    """Generate comma-separated search keywords for TikTok/IG/YouTube clip hunting."""
    resolved_topic = topic or classify_topic(title)
    clean_full = strip_emojis_and_punct(re.sub(r"\([^)]*\)", "", title)).strip()
    core = extract_core_phrase(title).lower()

    keywords: list[str] = []
    if core:
        keywords.append(f"{core} moments")
        keywords.append(f"{core} funny shorts")
        keywords.append(f"{core} viral clips")

    for topic_name, _, topic_kw_samples in TOPIC_RULES:
        if topic_name == resolved_topic:
            for sample in topic_kw_samples[:2]:
                if sample.lower() not in {k.lower() for k in keywords}:
                    keywords.append(sample)
            break
    else:
        keywords.append("viral moments shorts")

    if clean_full and clean_full.lower() not in {k.lower() for k in keywords}:
        keywords.append(clean_full)

    # Deduplicate while preserving order, max 5 concise keyword phrases
    deduped: list[str] = []
    seen: set[str] = set()
    for kw in keywords:
        norm = re.sub(r"\s+", " ", kw).strip()
        if norm and norm.lower() not in seen:
            seen.add(norm.lower())
            deduped.append(norm)
    return ", ".join(deduped[:5])
