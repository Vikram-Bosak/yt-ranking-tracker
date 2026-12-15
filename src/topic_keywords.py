"""Topic classification and 5 short (1-2 word) RAW-CLIP search keyword generator.

Avoids 'ranking', 'moments', 'shorts', 'viral', 'compilation', etc. so searches
surface original raw clips instead of pre-edited ranking videos.
"""

from __future__ import annotations

import re

TOPIC_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("School & Classroom", ("school", "classroom", "teacher", "student", "homework", "math", "exam", "college", "campus")),
    ("Babies & Kids", ("baby", "babies", "toddler", "kid", "kids", "child", "children", "infant")),
    ("Animals & Pets", ("dog", "dogs", "pug", "pugs", "puppy", "cat", "cats", "kitten", "pet", "pets", "animal", "horse", "snake", "fox", "panda", "lion", "bear", "monkey", "bird", "shark")),
    ("Voice & Sound", ("voice", "sound", "audio", "sing", "singing", "song", "music", "mic", "beatbox", "scream", "laugh")),
    ("Construction & Tools", ("construction", "building", "excavator", "crane", "concrete", "demolition", "tree falling", "chainsaw", "knife", "sharp", "cutting", "cut", "3d print")),
    ("Cars & Driving", ("car", "cars", "truck", "bike", "motorcycle", "drift", "crash", "traffic", "driver", "parking", "road", "longboard")),
    ("Sports & Stunts", ("gym", "strength", "lift", "football", "soccer", "basketball", "cricket", "boxing", "ufc", "mma", "taekwondo", "kungfu", "karate", "skate", "skating", "ski", "zipline", "aiming", "archery")),
    ("Food & Cooking", ("food", "cook", "cooking", "chef", "cake", "pizza", "kitchen", "eat", "eating", "bite", "crunchy", "restaurant")),
    ("Pranks & Comedy", ("prank", "comedy", "funny", "meme", "memes", "gas", "fart", "nightmare", "dude", "dudes", "bedtime")),
    ("Tech & Gaming", ("gta", "game", "gaming", "screen protector", "phone", "pc", "robot")),
    ("Nature & Weather", ("ice", "snow", "temperature", "heat", "hot", "water", "slide", "storm", "fire", "christmas")),
    ("Relationship & Family", ("mom", "dad", "mother", "father", "couple", "bf", "gf", "wife", "husband", "wedding", "love")),
    ("Tattoo & Makeover", ("tattoo", "haircut", "barber", "makeup", "nail", "salon")),
]

# Subject triggers -> 5 crisp 1-2 word raw-clip queries (never ranking terms!)
RAW_SUBJECT_BANK: list[tuple[tuple[str, ...], list[str]]] = [
    (("don't check the sound", "dont check the sound", "check the sound"), ["mic prank", "loud scream", "funny audio", "jump scare", "voice crack"]),
    (("voice", "audio", "mic"), ["deep voice", "voice prank", "voice changer", "funny voice", "mic drop"]),
    (("pug", "pugs"), ["funny pug", "pug puppy", "grumpy pug", "pug tantrum", "pug snort"]),
    (("guard dog",), ["guard dog", "k9 dog", "dog bark", "german shepherd", "malinois"]),
    (("hand in", "paw"), ["dog paw", "dog trick", "smart dog", "golden retriever", "puppy training"]),
    (("dog", "dogs", "puppy"), ["funny dog", "dog fail", "puppy play", "dog reaction", "silly dog"]),
    (("fat cat", "chonk"), ["fat cat", "chonky cat", "big cat", "lazy cat", "cat loaf"]),
    (("cat", "cats", "kitten"), ["funny cat", "cat fail", "cat jump", "angry cat", "silly kitten"]),
    (("red panda",), ["red panda", "baby panda", "panda play", "cute panda", "zoo animal"]),
    (("horse",), ["funny horse", "horse fail", "horse jump", "wild horse", "horse riding"]),
    (("snake",), ["pet snake", "snake strike", "python", "snake fail", "wild snake"]),
    (("fox",), ["pet fox", "funny fox", "fox laugh", "wild fox", "baby fox"]),
    (("baby", "babies", "toddler"), ["baby laughing", "baby reaction", "funny toddler", "baby surprised", "cute baby"]),
    (("roller skate", "rollerblade"), ["roller skate", "skate fall", "skating rink", "rollerblade", "skate fail"]),
    (("ice skating", "ice skate"), ["ice skating", "figure skate", "ice hockey", "hockey check", "frozen pond"]),
    (("longboard",), ["longboard", "skateboard", "speed wobble", "downhill skate", "skate bail"]),
    (("ski", "skiing"), ["skiing", "ski crash", "snowboard", "ski jump", "powder snow"]),
    (("zipline",), ["zipline fail", "zipline fall", "rope swing", "zip line", "water jump"]),
    (("slide",), ["water slide", "big slide", "playground slide", "slide fail", "snow slide"]),
    (("ice",), ["slipping ice", "frozen lake", "ice fail", "icicle drop", "snow slip"]),
    (("temperature", "hottest", "heat"), ["extreme heat", "melting", "desert heat", "boiling water", "hot weather"]),
    (("christmas", "santa"), ["christmas fail", "santa prank", "xmas tree", "snow prank", "holiday fail"]),
    (("tree falling", "tree", "lumber"), ["tree falling", "lumberjack", "chainsaw", "wood cutting", "timber fall"]),
    (("strength", "lift", "gym"), ["heavy deadlift", "strongman", "arm wrestling", "gym lift", "calisthenics"]),
    (("football", "soccer"), ["football skill", "soccer trick", "goal save", "football tackle", "nutmeg"]),
    (("aiming", "aim"), ["trick shot", "bullseye", "archery", "dart throw", "bottle flip"]),
    (("sharpness", "cutting", "cut", "knife"), ["sharp knife", "knife test", "sword cut", "satisfying cut", "blade test"]),
    (("3d print", "3d printed"), ["3d print", "3d printer", "fidget toy", "cool gadget", "print timelapse"]),
    (("crowd",), ["stadium crowd", "crowd hype", "fans cheering", "concert crowd", "arena reaction"]),
    (("gas", "fart"), ["fart prank", "elevator prank", "funny prank", "awkward reaction", "friend prank"]),
    (("guys being dudes", "dudes"), ["bros funny", "guys prank", "backyard stunt", "funny boys", "dumb stunt"]),
    (("school", "math", "classroom", "teacher"), ["school prank", "classroom fail", "teacher reaction", "student funny", "exam meme"]),
    (("bedtime", "sleep"), ["sleeping funny", "waking up", "tired fail", "sleep prank", "morning alarm"]),
    (("screen protector", "phone"), ["screen protector", "phone repair", "phone drop", "tech fail", "bubble fail"]),
    (("stick",), ["sword stick", "cool stick", "boys funny", "stick fight", "woods find"]),
    (("crunchy", "bite", "food"), ["crispy chicken", "crunchy food", "mukbang", "fried chicken", "food reaction"]),
    (("gta", "game", "gaming"), ["gta 6", "gamer rage", "gaming fail", "controller throw", "setup tour"]),
    (("tattoo",), ["tattoo fail", "tattoo reaction", "bad tattoo", "tattoo artist", "ink prank"]),
    (("car", "truck", "drift", "crash"), ["car drift", "near miss", "truck fail", "car crash", "dashcam"]),
    (("construction", "excavator", "crane", "demolition"), ["excavator", "crane fail", "demolition", "heavy machine", "worker fail"]),
    (("objects", "nightmare"), ["broken toy", "cursed object", "weird gadget", "funny face", "optical illusion"]),
]

BANNED_SINGLE_WORDS = {
    "ranking", "rank", "ranks", "moments", "moment", "shorts", "short",
    "viral", "clips", "clip", "compilation", "top", "best", "worst",
    "funniest", "funnest", "funny", "cutest", "cute", "craziest", "crazy",
    "wildest", "wild", "insane", "most", "epic", "unbelievable", "uncanny",
    "absurd", "impressive", "ever", "the", "a", "an", "of", "in", "on", "to",
    "and", "or", "for", "with", "being", "having", "your", "requires", "every",
    "everyone", "going", "different", "kind", "hits", "usa", "trend", "video", "videos",
}

RAW_TOPIC_FALLBACKS: dict[str, list[str]] = {
    "School & Classroom": ["school prank", "classroom fail", "student funny", "teacher reaction", "hallway chaos"],
    "Babies & Kids": ["baby laughing", "funny toddler", "baby reaction", "kid prank", "toddler fail"],
    "Animals & Pets": ["funny dog", "funny cat", "pet reaction", "animal fail", "silly puppy"],
    "Voice & Sound": ["mic prank", "voice prank", "funny audio", "scream fail", "deep voice"],
    "Construction & Tools": ["excavator", "chainsaw", "crane fail", "demolition", "worker fail"],
    "Cars & Driving": ["car drift", "dashcam", "near miss", "parking fail", "truck stunt"],
    "Sports & Stunts": ["trick shot", "gym lift", "skate fail", "parkour", "goal save"],
    "Food & Cooking": ["cooking fail", "chef trick", "crispy food", "kitchen fire", "street food"],
    "Pranks & Comedy": ["funny prank", "scare prank", "bro stunt", "friend fail", "instant karma"],
    "Tech & Gaming": ["gamer rage", "phone drop", "3d print", "robot fail", "vr fail"],
    "Nature & Weather": ["slipping ice", "storm wind", "snow fail", "water slide", "tree falling"],
    "Relationship & Family": ["couple prank", "mom prank", "dad joke", "wedding fail", "husband prank"],
    "Tattoo & Makeover": ["barber prank", "haircut fail", "tattoo reaction", "makeup fail", "salon reaction"],
    "Viral Moments & Fails": ["funny fail", "instant karma", "scare prank", "lucky save", "public prank"],
}


def strip_emojis_and_punct(text: str) -> str:
    no_hash = re.sub(r"#\S+", " ", text)
    no_parens = re.sub(r"\([^)]*\)", " ", no_hash)
    ascii_ish = re.sub(r"[^a-zA-Z0-9\s'-]", " ", no_parens)
    return re.sub(r"\s+", " ", ascii_ish).strip().lower()


def classify_topic(title: str) -> str:
    lower = title.lower()
    for topic_name, triggers in TOPIC_RULES:
        if any(re.search(rf"\b{re.escape(t)}\b", lower) or t in lower for t in triggers):
            return topic_name
    return "Viral Moments & Fails"


def _is_clean_raw_kw(kw: str) -> bool:
    words = [w.strip("'-") for w in kw.lower().split() if w.strip("'-")]
    if not words or len(words) > 2:
        return False
    # Never allow ranking/compilation/clickbait words alone or inside short keyword
    bad_terms = {"ranking", "moments", "shorts", "viral", "clips", "compilation", "uncanny", "absurd", "usa"}
    if any(w in bad_terms for w in words):
        return False
    return True


def _extract_subject_words(title: str) -> list[str]:
    cleaned = strip_emojis_and_punct(title)
    words = [w for w in cleaned.split() if w not in BANNED_SINGLE_WORDS and len(w) >= 2]
    return words


def generate_search_keywords(title: str, topic: str | None = None) -> str:
    """Return exactly 5 short (1-2 word) raw-clip search keywords without ranking fluff."""
    resolved_topic = topic or classify_topic(title)
    lower_clean = strip_emojis_and_punct(title)

    picked: list[str] = []
    seen: set[str] = set()

    def add_kw(candidate: str) -> None:
        c = re.sub(r"\s+", " ", candidate.strip().lower())
        if not c or c in seen or not _is_clean_raw_kw(c):
            return
        seen.add(c)
        picked.append(c)

    # 1. Exact subject matches from RAW_SUBJECT_BANK
    for triggers, raw_kws in RAW_SUBJECT_BANK:
        if any(
            (re.search(rf"\b{re.escape(t)}\b", lower_clean) if " " not in t else t in lower_clean)
            for t in triggers
        ):
            for kw in raw_kws:
                add_kw(kw)
                if len(picked) >= 5:
                    return ", ".join(picked[:5])

    # 2. Synthesize 1-2 word concrete nouns/actions directly from cleaned title
    subj_words = _extract_subject_words(title)
    if len(subj_words) >= 2:
        add_kw(f"{subj_words[0]} {subj_words[1]}")
        add_kw(f"{subj_words[-2]} {subj_words[-1]}")
    if subj_words:
        main = subj_words[0]
        add_kw(f"{main} fail")
        add_kw(f"{main} prank")
        add_kw(f"{main} reaction")

    # 3. Top up cleanly to 5 with raw topic keywords (no ranking/moments/shorts!)
    for fb in RAW_TOPIC_FALLBACKS.get(resolved_topic, RAW_TOPIC_FALLBACKS["Viral Moments & Fails"]):
        add_kw(fb)
        if len(picked) >= 5:
            break

    for fb in RAW_TOPIC_FALLBACKS["Viral Moments & Fails"]:
        if len(picked) >= 5:
            break
        add_kw(fb)

    return ", ".join(picked[:5])
