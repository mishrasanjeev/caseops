from __future__ import annotations

import re

__all__ = [
    "GSTIN_FORMAT_MESSAGE",
    "GSTIN_STATE_CODES",
    "GSTIN_STATE_MESSAGE",
    "PAN_FORMAT_MESSAGE",
    "PAN_GSTIN_MISMATCH_MESSAGE",
    "_GSTIN_PATTERN",
    "_PAN_PATTERN",
    "_state_code",
    "gst_state_code_for_place",
    "normalise_gstin",
    "normalise_pan",
]


def _state_code(value: str | None) -> str | None:
    if not value:
        return None
    cleaned = value.strip()
    return cleaned[:2] if len(cleaned) >= 2 and cleaned[:2].isdigit() else None


# Statutory GST state codes (public record). Used to resolve a free-text place
# of supply to the code the CGST/SGST-vs-IGST split is keyed on.
_GST_STATE_CODES: dict[str, str] = {
    "jammu and kashmir": "01",
    "himachal pradesh": "02",
    "punjab": "03",
    "chandigarh": "04",
    "uttarakhand": "05",
    "haryana": "06",
    "delhi": "07",
    "rajasthan": "08",
    "uttar pradesh": "09",
    "bihar": "10",
    "sikkim": "11",
    "arunachal pradesh": "12",
    "nagaland": "13",
    "manipur": "14",
    "mizoram": "15",
    "tripura": "16",
    "meghalaya": "17",
    "assam": "18",
    "west bengal": "19",
    "jharkhand": "20",
    "odisha": "21",
    "chhattisgarh": "22",
    "madhya pradesh": "23",
    "gujarat": "24",
    "dadra and nagar haveli and daman and diu": "26",
    "maharashtra": "27",
    "karnataka": "29",
    "goa": "30",
    "lakshadweep": "31",
    "kerala": "32",
    "tamil nadu": "33",
    "puducherry": "34",
    "andaman and nicobar islands": "35",
    "telangana": "36",
    "andhra pradesh": "37",
    "ladakh": "38",
}
# Names the register also answers to.
_GST_STATE_ALIASES: dict[str, str] = {
    "new delhi": "07",
    "nct of delhi": "07",
    "orissa": "21",
    "pondicherry": "34",
    "uttaranchal": "05",
    "other territory": "97",
    "centre jurisdiction": "99",
}


# ENH-001: GSTIN state codes that can be issued today: the register above plus
# 97 (Other Territory) and 99 (Centre Jurisdiction). apps/web/lib/tax-identifiers.ts
# mirrors this list and the messages below (pinned by a parity test).
GSTIN_STATE_CODES = frozenset(_GST_STATE_CODES.values()) | {"97", "99"}
_GSTIN_PATTERN = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
_PAN_PATTERN = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
GSTIN_FORMAT_MESSAGE = (
    "Enter a 15-character GSTIN: a 2-digit state code, the 10-character PAN, "
    "an entity number, Z and a check character (for example 07AAAFK1234Q1Z2)."
)
GSTIN_STATE_MESSAGE = "The GSTIN must start with a valid GST state code (01 to 38, 97 or 99)."
PAN_FORMAT_MESSAGE = (
    "Enter a 10-character PAN: 5 letters, 4 digits and a letter (for example AAAFK1234Q)."
)
PAN_GSTIN_MISMATCH_MESSAGE = "The PAN must match characters 3 to 12 of the GSTIN."


def _compact_identifier(value: str) -> str:
    return "".join(value.split()).upper()


def normalise_gstin(value: str) -> str:
    """Upper-case, space-free GSTIN, or ``ValueError`` with a user-facing message.

    Checks the format and the state code. The check character is not verified.
    """

    gstin = _compact_identifier(value)
    if not _GSTIN_PATTERN.fullmatch(gstin):
        raise ValueError(GSTIN_FORMAT_MESSAGE)
    if gstin[:2] not in GSTIN_STATE_CODES:
        raise ValueError(GSTIN_STATE_MESSAGE)
    return gstin


def normalise_pan(value: str, *, gstin: str | None = None) -> str:
    pan = _compact_identifier(value)
    if not _PAN_PATTERN.fullmatch(pan):
        raise ValueError(PAN_FORMAT_MESSAGE)
    if gstin is not None and gstin[2:12] != pan:
        raise ValueError(PAN_GSTIN_MISMATCH_MESSAGE)
    return pan


def gst_state_code_for_place(value: str | None) -> str | None:
    """Resolve a place of supply to its GST state code.

    Accepts either a state name or the two-digit code itself. Returns None when
    the value is empty or is not a recognised state, so the caller can fall back
    rather than guess a tax head.
    """
    if not value:
        return None
    cleaned = " ".join(value.strip().split())
    if not cleaned:
        return None
    direct = _state_code(cleaned)
    if direct is not None and len(cleaned) <= 2:
        return direct
    key = cleaned.casefold().replace("&", "and")
    key = " ".join(key.replace(",", " ").split())
    return _GST_STATE_CODES.get(key) or _GST_STATE_ALIASES.get(key)
