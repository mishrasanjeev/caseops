"""Shared field-level input validation helpers across CaseOps API schemas.

Centralizes meaningful-text, legal-name, phone, postal-code, case-identifier,
slug, and strategy-title rules so create, edit, and bulk endpoints reject
numeric-only, symbol-only, or malformed inputs consistently without breaking
legitimate Indian legal names, case citations, or corporate suffixes.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import date
from urllib.parse import urlsplit

# Reject ASCII control chars (except \n, \r, \t for multiline fields).
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_REPEATED_GARBAGE_SINGLE_RE = re.compile(r"[@#$%!*?^~]{2,}")
_REPEATED_GARBAGE_MULTI_RE = re.compile(r"[@$%^~]{2,}|[@#$%!^~]{3,}")
_MARKDOWN_HEADING_PREFIX_RE = re.compile(r"(?m)^[ \t]*(?:>[ \t]*)?#{1,6}(?=[ \t]+\S)")
_DISALLOWED_NAME_SYMBOL_RE = re.compile(r"[@#$%!*?^~<>{}\[\]|\\\"`=+]")
_REPEATED_NAME_PUNCT_RE = re.compile(r"[.,'\-&/]{3,}")
_REPEATED_CASE_PUNCT_RE = re.compile(r"[./()\-:,&'#]{3,}")
_CNR_STANDARD_RE = re.compile(r"^[A-Z]{4}[0-9]{10,14}$")
_CNR_FALLBACK_RE = re.compile(r"^[A-Z0-9]{8,24}$")
_CASE_NUMBER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\s./()\-:,&'#]{1,119}$")
_INVOICE_PREFIX_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\-_/]{0,23}$")
_SAC_HSN_RE = re.compile(r"^[0-9]{4,8}$")
_PHONE_ALLOWED_RE = re.compile(r"^\+?[0-9][0-9\s\-().]{6,22}[0-9]$")
_POSTAL_INDIA_RE = re.compile(r"^[1-9][0-9]{5}$")
_POSTAL_GENERIC_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\s\-]{2,11}$")
_TEAM_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_STRATEGY_TITLE_ALLOWED_RE = re.compile(r"^[A-Za-z0-9\s.\-/():&',]+$")
_EMAIL_BASIC_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$")
_GSTIN_VALID_STATE_CODES: frozenset[str] = frozenset(
    {f"{code:02d}" for code in range(1, 39)} | {"97", "99"}
)
_GSTIN_SHAPE_RE = re.compile(r"^[0-9]{2}[0-9A-Z]{13}$")

# Ambiguous 2-letter codes that collide between Indian states/courts and ISO countries.
AMBIGUOUS_JURISDICTION_CODES: frozenset[str] = frozenset({"SC", "MH", "TN", "CH"})

MIN_CALENDAR_YEAR = 1900
MAX_CALENDAR_YEAR = 2100


def has_letter(value: str) -> bool:
    """True when the string contains at least one Unicode letter."""

    return any(unicodedata.category(ch).startswith("L") for ch in value)


def is_numeric_or_symbol_only(value: str) -> bool:
    """True when a non-empty string contains zero letters (digits/punctuation only)."""

    stripped = value.strip()
    if not stripped:
        return False
    return not has_letter(stripped)


def validate_meaningful_text(
    value: str | None,
    *,
    field_label: str,
    required: bool = False,
    min_length: int = 2,
    max_length: int | None = None,
    allow_multiline: bool = False,
) -> str | None:
    """Ensure a text field contains meaningful letters (not numbers/symbols/garbage)."""

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError(f"{field_label} contains unsupported control characters.")
    if not allow_multiline and ("\n" in cleaned or "\r" in cleaned):
        cleaned = " ".join(cleaned.split())
    if len(cleaned) < min_length:
        raise ValueError(f"{field_label} must be at least {min_length} characters.")
    if max_length is not None and len(cleaned) > max_length:
        raise ValueError(f"{field_label} must be at most {max_length} characters.")
    if is_numeric_or_symbol_only(cleaned):
        raise ValueError(
            f"{field_label} must contain letters and cannot be only numbers or special characters."
        )
    if allow_multiline:
        garbage_target = _MARKDOWN_HEADING_PREFIX_RE.sub("", cleaned)
        garbage_re = _REPEATED_GARBAGE_MULTI_RE
    else:
        garbage_target = cleaned
        garbage_re = _REPEATED_GARBAGE_SINGLE_RE
    if garbage_re.search(garbage_target):
        raise ValueError(f"{field_label} contains unsupported repeated special characters.")
    return cleaned


def _letter_count(value: str) -> int:
    return sum(1 for ch in value if unicodedata.category(ch).startswith("L"))


def validate_person_or_org_name(
    value: str | None,
    *,
    field_label: str,
    required: bool = False,
    min_length: int = 2,
    max_length: int = 255,
    min_letters: int = 1,
) -> str | None:
    """Validate an individual, firm, or party name.

    Permits Unicode letters, digits (for legal entities such as ``3M India``),
    spaces, and standard legal punctuation (``. , ' - ( ) & /``) while rejecting
    numeric-only, symbol-only, and disallowed special characters (``@ # $ % !``).
    """

    cleaned = validate_meaningful_text(
        value,
        field_label=field_label,
        required=required,
        min_length=min_length,
        max_length=max_length,
        allow_multiline=False,
    )
    if cleaned is None:
        return None
    if _DISALLOWED_NAME_SYMBOL_RE.search(cleaned) or _REPEATED_NAME_PUNCT_RE.search(cleaned):
        raise ValueError(
            f"{field_label} contains unsupported special characters; use letters, spaces, "
            "and standard name punctuation."
        )
    if min_letters > 1 and _letter_count(cleaned) < min_letters:
        raise ValueError(
            f"{field_label} must contain at least {min_letters} letters and cannot be only "
            "numbers or special characters."
        )
    return cleaned


def validate_place_name(
    value: str | None,
    *,
    field_label: str,
    required: bool = False,
    min_length: int = 2,
    max_length: int = 120,
) -> str | None:
    """Validate a city, state, district, or country name."""

    cleaned = validate_meaningful_text(
        value,
        field_label=field_label,
        required=required,
        min_length=min_length,
        max_length=max_length,
        allow_multiline=False,
    )
    if cleaned is None:
        return None
    if _DISALLOWED_NAME_SYMBOL_RE.search(cleaned) or _REPEATED_NAME_PUNCT_RE.search(cleaned):
        raise ValueError(
            f"{field_label} contains unsupported special characters; enter a valid place name."
        )
    return cleaned


def validate_address_text(
    value: str | None,
    *,
    field_label: str,
    required: bool = False,
    min_length: int = 2,
    max_length: int = 255,
) -> str | None:
    """Validate street/address text: permits plot numbers, rejects numeric/symbol-only."""

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError(f"{field_label} contains unsupported control characters.")
    if len(cleaned) < min_length:
        raise ValueError(f"{field_label} must be at least {min_length} characters.")
    if len(cleaned) > max_length:
        raise ValueError(f"{field_label} must be at most {max_length} characters.")
    if not has_letter(cleaned):
        raise ValueError(
            f"{field_label} must include letters and cannot be only numbers or special characters."
        )
    if _REPEATED_GARBAGE_SINGLE_RE.search(cleaned):
        raise ValueError(f"{field_label} contains unsupported repeated special characters.")
    return cleaned


def validate_phone(
    value: str | None,
    *,
    field_label: str = "Phone",
    required: bool = False,
) -> str | None:
    """Validate international or Indian phone numbers (7-15 digits, no letters or all zeros)."""

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if any(ch.isalpha() for ch in cleaned):
        raise ValueError(f"{field_label} cannot contain letters.")
    digits = [ch for ch in cleaned if ch.isdigit()]
    if (
        len(digits) < 7
        or len(digits) > 15
        or set(digits) == {"0"}
        or not _PHONE_ALLOWED_RE.match(cleaned)
    ):
        raise ValueError(
            f"Enter a valid {field_label.lower()} with 7 to 15 digits (optional + country code)."
        )
    return cleaned


def validate_postal_code(
    value: str | None,
    *,
    country: str | None = None,
    field_label: str = "Postal code",
) -> str | None:
    """Validate 6-digit Indian PIN codes or standard international postal codes."""

    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    normalized_country = (country or "India").strip().lower()
    if normalized_country in {"india", "in", ""}:
        if not _POSTAL_INDIA_RE.match(cleaned):
            raise ValueError(f"{field_label} must be a valid 6-digit Indian PIN code.")
        return cleaned
    if not _POSTAL_GENERIC_RE.match(cleaned):
        raise ValueError(f"Enter a valid {field_label.lower()}.")
    return cleaned


def validate_cnr_number(value: str | None) -> str | None:
    """Validate Indian eCourts CNR format (16-char standard or 8-24 char alphanumeric)."""

    if value is None:
        return None
    cleaned = re.sub(r"[\s\-_./]", "", value.strip().upper())
    if not cleaned:
        return None
    has_alpha = any(ch.isalpha() for ch in cleaned)
    has_variety = len(set(cleaned)) >= 2
    if not (
        _CNR_STANDARD_RE.match(cleaned)
        or (_CNR_FALLBACK_RE.match(cleaned) and has_alpha and has_variety)
    ):
        raise ValueError(
            "CNR number must be 8 to 24 alphanumeric characters containing letters "
            "(e.g. DLHC010317282019)."
        )
    return cleaned


def validate_case_number(value: str | None, *, field_label: str = "Case number") -> str | None:
    """Validate court case number or temporary e-case number."""

    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    alnum_count = sum(1 for ch in cleaned if ch.isalnum())
    if (
        not _CASE_NUMBER_RE.match(cleaned)
        or alnum_count < 2
        or _REPEATED_CASE_PUNCT_RE.search(cleaned)
    ):
        raise ValueError(
            f"{field_label} must contain letters or digits and permitted separators "
            "(/, -, ., (, ))."
        )
    return cleaned


def validate_gstin(
    value: str | None,
    *,
    field_label: str = "GSTIN",
    required: bool = False,
) -> str | None:
    """Validate 15-character Indian GSTIN with valid state code and alphanumeric structure."""

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip().upper()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if (
        not _GSTIN_SHAPE_RE.match(cleaned)
        or cleaned[:2] not in _GSTIN_VALID_STATE_CODES
        or not any(ch.isalpha() for ch in cleaned[2:])
    ):
        raise ValueError(
            f"{field_label} must be 15 characters starting with a valid 2-digit Indian "
            "state code (01-38, 97, or 99) followed by 13 alphanumeric characters."
        )
    return cleaned


def validate_invoice_prefix(value: str | None) -> str | None:
    """Validate alphanumeric invoice prefix with optional - / _ separators."""

    if value is None:
        return None
    cleaned = value.strip().upper()
    if not cleaned:
        raise ValueError("Invoice prefix is required.")
    if not _INVOICE_PREFIX_RE.match(cleaned) or not any(ch.isalpha() for ch in cleaned):
        raise ValueError(
            "Invoice prefix must start with a letter or digit, contain at least one letter, "
            "and use only letters, digits, hyphens, underscores, or slashes."
        )
    return cleaned


def validate_sac_hsn(value: str | None) -> str | None:
    """Validate 4-to-8 digit GST SAC/HSN code."""

    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not _SAC_HSN_RE.match(cleaned):
        raise ValueError("SAC/HSN code must be 4 to 8 digits (e.g. 998211).")
    return cleaned


_EMPLOYEE_CODE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\-_./ ]{0,79}$")
_REPEATED_CODE_PUNCT_RE = re.compile(r"[\-_./]{3,}")


def validate_employee_code(
    value: str | None,
    *,
    field_label: str = "Employee code",
) -> str | None:
    """Validate optional employee identifier (alphanumeric with - _ . / separators)."""

    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError(f"{field_label} contains unsupported control characters.")
    if len(cleaned) > 80:
        raise ValueError(f"{field_label} must be at most 80 characters.")
    if (
        not _EMPLOYEE_CODE_RE.match(cleaned)
        or not any(ch.isalnum() for ch in cleaned)
        or _REPEATED_CODE_PUNCT_RE.search(cleaned)
    ):
        raise ValueError(
            f"{field_label} must start with a letter or digit and use only letters, digits, "
            "spaces, hyphens, underscores, dots, or slashes."
        )
    return cleaned


def validate_team_name(value: str) -> str:
    """Team name: >=2 chars, contains at least one letter, not digits/symbols/spaces only."""

    result = validate_meaningful_text(
        value,
        field_label="Team name",
        required=True,
        min_length=2,
        max_length=120,
    )
    assert result is not None
    return result


def validate_team_slug(value: str) -> str:
    """Team slug: lowercase letters, digits, single hyphens; no leading/trailing/double hyphen."""

    cleaned = value.strip()
    if len(cleaned) < 2 or len(cleaned) > 80:
        raise ValueError("Team slug must be between 2 and 80 characters.")
    if cleaned != cleaned.lower():
        raise ValueError(
            "Team slug must contain only lowercase letters, digits, and single hyphens."
        )
    if cleaned.startswith("-") or cleaned.endswith("-") or "--" in cleaned:
        raise ValueError(
            "Team slug cannot start or end with a hyphen or contain consecutive hyphens."
        )
    if not _TEAM_SLUG_RE.match(cleaned):
        raise ValueError(
            "Team slug must contain only lowercase letters, digits, and single hyphens."
        )
    return cleaned


def validate_workspace_slug(value: str) -> str:
    """Workspace address: no whitespace, 2-80 chars, lowercase letters/digits/single hyphens."""

    if not value:
        raise ValueError("Workspace address is required.")
    if any(ch.isspace() for ch in value):
        raise ValueError("Workspace address cannot contain spaces or whitespace.")
    if len(value) < 2 or len(value) > 80:
        raise ValueError("Workspace address must be between 2 and 80 characters.")
    if value != value.lower():
        raise ValueError(
            "Workspace address must contain only lowercase letters, digits, and single hyphens."
        )
    if value.startswith("-") or value.endswith("-") or "--" in value:
        raise ValueError(
            "Workspace address cannot start or end with a hyphen or contain consecutive hyphens."
        )
    if not _TEAM_SLUG_RE.match(value):
        raise ValueError(
            "Workspace address must contain only lowercase letters, digits, and single hyphens."
        )
    return value


def validate_strategy_title(value: str) -> str:
    """Strategy Plan title (BUG-041): >=8 chars, meaningful text, permitted punctuation."""

    cleaned = value.strip()
    if len(cleaned) < 8:
        raise ValueError("Strategy plan title must be at least 8 characters.")
    if len(cleaned) > 255:
        raise ValueError("Strategy plan title must be at most 255 characters.")
    if is_numeric_or_symbol_only(cleaned):
        raise ValueError(
            "Strategy plan title must contain letters and cannot be only numbers or symbols."
        )
    if not _STRATEGY_TITLE_ALLOWED_RE.match(cleaned):
        raise ValueError("Strategy plan title contains unsupported special characters.")
    return cleaned


def validate_email_address(
    value: str | None,
    *,
    field_label: str = "Email",
    required: bool = False,
) -> str | None:
    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if len(cleaned) > 254 or not _EMAIL_BASIC_RE.match(cleaned):
        raise ValueError(f"Enter a valid {field_label.lower()} address.")
    local, domain = cleaned.split("@", 1)
    if (
        not local
        or not domain
        or local.startswith(".")
        or local.endswith(".")
        or ".." in local
        or ".." in domain
        or any(
            not label or label.startswith("-") or label.endswith("-") for label in domain.split(".")
        )
    ):
        raise ValueError(f"Enter a valid {field_label.lower()} address.")
    return cleaned


def validate_calendar_date(
    value: date | None,
    *,
    field_label: str = "Date",
) -> date | None:
    """Reject absurd out-of-range calendar dates (must be within 1900-2100)."""

    if value is None:
        return None
    if value.year < MIN_CALENDAR_YEAR or value.year > MAX_CALENDAR_YEAR:
        raise ValueError(
            f"{field_label} must be between {MIN_CALENDAR_YEAR} and {MAX_CALENDAR_YEAR}."
        )
    return value


def validate_jurisdiction_list(values: list[str] | None) -> list[str]:
    """Validate comma-separated jurisdictions/countries (no numeric/symbol-only/ambiguous)."""

    if not values:
        return []
    cleaned_list: list[str] = []
    for raw in values:
        item = raw.strip()
        if not item:
            continue
        if is_numeric_or_symbol_only(item) or len(item) < 2:
            raise ValueError(f"Jurisdiction '{item}' must be a valid jurisdiction or country name.")
        if item.upper() in AMBIGUOUS_JURISDICTION_CODES:
            raise ValueError(
                f"Use the full country or court name instead of ambiguous code '{item}'."
            )
        cleaned_list.append(item)
    return cleaned_list


def validate_practice_area_list(values: list[str] | None) -> list[str]:
    """Validate comma-separated practice area names."""

    if not values:
        return []
    cleaned_list: list[str] = []
    for raw in values:
        item = raw.strip()
        if not item:
            continue
        if is_numeric_or_symbol_only(item) or len(item) < 2:
            raise ValueError(
                f"Practice area '{item}' must contain letters, not only numbers or symbols."
            )
        cleaned_list.append(item)
    return cleaned_list


_DISALLOWED_IDENTIFIER_CHARS_RE = re.compile(r"[@#$%!*?^~;<>{}\[\]|\\\"'`=+,]")
_ISO_CURRENCY_RE = re.compile(r"^[A-Z]{3}$")

# Complete ISO 3166-1 alpha-2 country codes plus WIPO ST.3 regional/IP office codes.
VALID_IP_JURISDICTION_CODES: frozenset[str] = frozenset(
    {
        "AD",
        "AE",
        "AF",
        "AG",
        "AI",
        "AL",
        "AM",
        "AO",
        "AQ",
        "AR",
        "AS",
        "AT",
        "AU",
        "AW",
        "AX",
        "AZ",
        "BA",
        "BB",
        "BD",
        "BE",
        "BF",
        "BG",
        "BH",
        "BI",
        "BJ",
        "BL",
        "BM",
        "BN",
        "BO",
        "BQ",
        "BR",
        "BS",
        "BT",
        "BV",
        "BW",
        "BY",
        "BZ",
        "CA",
        "CC",
        "CD",
        "CF",
        "CG",
        "CH",
        "CI",
        "CK",
        "CL",
        "CM",
        "CN",
        "CO",
        "CR",
        "CU",
        "CV",
        "CW",
        "CX",
        "CY",
        "CZ",
        "DE",
        "DJ",
        "DK",
        "DM",
        "DO",
        "DZ",
        "EC",
        "EE",
        "EG",
        "EH",
        "ER",
        "ES",
        "ET",
        "FI",
        "FJ",
        "FK",
        "FM",
        "FO",
        "FR",
        "GA",
        "GB",
        "GD",
        "GE",
        "GF",
        "GG",
        "GH",
        "GI",
        "GL",
        "GM",
        "GN",
        "GP",
        "GQ",
        "GR",
        "GS",
        "GT",
        "GU",
        "GW",
        "GY",
        "HK",
        "HM",
        "HN",
        "HR",
        "HT",
        "HU",
        "ID",
        "IE",
        "IL",
        "IM",
        "IN",
        "IO",
        "IQ",
        "IR",
        "IS",
        "IT",
        "JE",
        "JM",
        "JO",
        "JP",
        "KE",
        "KG",
        "KH",
        "KI",
        "KM",
        "KN",
        "KP",
        "KR",
        "KW",
        "KY",
        "KZ",
        "LA",
        "LB",
        "LC",
        "LI",
        "LK",
        "LR",
        "LS",
        "LT",
        "LU",
        "LV",
        "LY",
        "MA",
        "MC",
        "MD",
        "ME",
        "MF",
        "MG",
        "MH",
        "MK",
        "ML",
        "MM",
        "MN",
        "MO",
        "MP",
        "MQ",
        "MR",
        "MS",
        "MT",
        "MU",
        "MV",
        "MW",
        "MX",
        "MY",
        "MZ",
        "NA",
        "NC",
        "NE",
        "NF",
        "NG",
        "NI",
        "NL",
        "NO",
        "NP",
        "NR",
        "NU",
        "NZ",
        "OM",
        "PA",
        "PE",
        "PF",
        "PG",
        "PH",
        "PK",
        "PL",
        "PM",
        "PN",
        "PR",
        "PS",
        "PT",
        "PW",
        "PY",
        "QA",
        "RE",
        "RO",
        "RS",
        "RU",
        "RW",
        "SA",
        "SB",
        "SC",
        "SD",
        "SE",
        "SG",
        "SH",
        "SI",
        "SJ",
        "SK",
        "SL",
        "SM",
        "SN",
        "SO",
        "SR",
        "SS",
        "ST",
        "SV",
        "SX",
        "SY",
        "SZ",
        "TC",
        "TD",
        "TF",
        "TG",
        "TH",
        "TJ",
        "TK",
        "TL",
        "TM",
        "TN",
        "TO",
        "TR",
        "TT",
        "TV",
        "TW",
        "TZ",
        "UA",
        "UG",
        "UM",
        "US",
        "UY",
        "UZ",
        "VA",
        "VC",
        "VE",
        "VG",
        "VI",
        "VN",
        "VU",
        "WF",
        "WS",
        "YE",
        "YT",
        "ZA",
        "ZM",
        "ZW",
        # WIPO ST.3 regional / intergovernmental IP offices
        "AP",
        "BX",
        "EA",
        "EM",
        "EP",
        "EU",
        "GC",
        "IB",
        "OA",
        "QZ",
        "WO",
        "XN",
        "XV",
    }
)


def validate_ip_identifier(
    value: str | None,
    *,
    field_label: str = "Identifier",
    required: bool = False,
    min_length: int = 1,
    max_length: int = 120,
    preserve_raw: bool = False,
) -> str | None:
    """Validate an IP registry/application/proceeding identifier.

    Allows Unicode letters and digits (including pure-numeric IP India / EUIPO /
    USPTO / WIPO numbers) with standard registry separators (-, –, /, ., _, :,
    parentheses, spaces), while rejecting blank, symbol-only, and disallowed
    special-character garbage such as ``@@@@####`` or ``@@@123###``.
    """

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError(f"{field_label} contains unsupported control characters.")
    if len(cleaned) < min_length:
        raise ValueError(f"{field_label} must be at least {min_length} characters.")
    if len(cleaned) > max_length:
        raise ValueError(f"{field_label} must be at most {max_length} characters.")
    if _DISALLOWED_IDENTIFIER_CHARS_RE.search(cleaned):
        raise ValueError(
            f"{field_label} contains unsupported special characters; use letters, "
            "numbers, spaces, or separators (-, /, ., _, :)."
        )
    if not any(ch.isalnum() for ch in cleaned):
        raise ValueError(f"{field_label} must contain at least one Unicode letter or number.")
    return value if preserve_raw else cleaned


def validate_filing_reference(
    value: str | None,
    *,
    field_label: str = "Reference",
    required: bool = True,
    min_length: int = 3,
    max_length: int = 255,
) -> str | None:
    """Validate an office filing / payment / communication reference.

    Rejects whitespace-only, symbol-only (@@@@####), disallowed garbage symbols,
    and numeric-only (123456789) values while permitting structured registry
    references such as ``TM-MUM-2026-008451`` or ``registry:fixture``.
    """

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError(f"{field_label} contains unsupported control characters.")
    if len(cleaned) < min_length:
        raise ValueError(f"{field_label} must be at least {min_length} characters.")
    if len(cleaned) > max_length:
        raise ValueError(f"{field_label} must be at most {max_length} characters.")
    if _DISALLOWED_IDENTIFIER_CHARS_RE.search(cleaned):
        raise ValueError(
            f"{field_label} contains unsupported special characters; use letters, "
            "numbers, and standard separators (-, /, ., _, :)."
        )
    if not has_letter(cleaned):
        raise ValueError(
            f"{field_label} must include at least one letter and cannot be only "
            "numbers or special characters."
        )
    return cleaned


_CANONICAL_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)


def validate_evidence_reference(
    value: str | None,
    *,
    field_label: str = "Evidence reference",
    required: bool = True,
    min_length: int = 2,
    max_length: int = 500,
    require_letter: bool = False,
) -> str | None:
    """Validate a document or evidence reference string.

    Permits structured references, URIs, document IDs, and filenames while
    rejecting blank, control-char, symbol-only (@@@@####), and symbol-wrapped
    garbage (@@@123###).
    """

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError(f"{field_label} contains unsupported control characters.")
    if len(cleaned) < min_length:
        raise ValueError(f"{field_label} must be at least {min_length} characters.")
    if len(cleaned) > max_length:
        raise ValueError(f"{field_label} must be at most {max_length} characters.")
    if not any(ch.isalnum() for ch in cleaned):
        raise ValueError(f"{field_label} cannot contain only special characters.")
    if re.search(r"[@#$%!*?]{2,}", cleaned):
        raise ValueError(f"{field_label} contains unsupported repeated special characters.")
    if require_letter and not has_letter(cleaned) and not _CANONICAL_UUID_RE.match(cleaned):
        raise ValueError(
            f"{field_label} must contain at least one letter and cannot be only "
            "numbers or special characters."
        )
    return cleaned


def validate_evidence_reference_list(
    values: list[str],
    *,
    field_label: str = "References",
    min_length: int = 2,
    max_length: int = 500,
    require_letter: bool = True,
) -> list[str]:
    """Validate every entry in an evidence/document reference list."""

    cleaned_items: list[str] = []
    for item in values:
        cleaned = validate_evidence_reference(
            item,
            field_label=field_label,
            required=True,
            min_length=min_length,
            max_length=max_length,
            require_letter=require_letter,
        )
        assert cleaned is not None
        cleaned_items.append(cleaned)
    return cleaned_items


def validate_trademark_class_number(
    value: object,
    *,
    field_label: str = "Trademark class number",
) -> int:
    """Validate a Nice trademark class number strictly in integer range 1..45."""

    if isinstance(value, bool):
        raise ValueError(f"{field_label} must be an integer between 1 and 45.")
    if isinstance(value, int):
        number = value
    elif isinstance(value, str):
        cleaned = value.strip()
        if not cleaned or not cleaned.isascii() or not cleaned.isdigit():
            raise ValueError(f"{field_label} must be an integer between 1 and 45.")
        number = int(cleaned)
    else:
        raise ValueError(f"{field_label} must be an integer between 1 and 45.")
    if not 1 <= number <= 45:
        raise ValueError(f"{field_label} must be an integer between 1 and 45.")
    return number


def validate_iso_currency_code(
    value: str | None,
    *,
    field_label: str = "Currency",
    required: bool = True,
) -> str | None:
    """Validate a 3-letter ISO-4217 alphabetic currency code (e.g. INR, USD, EUR)."""

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip().upper()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if not _ISO_CURRENCY_RE.match(cleaned):
        raise ValueError(f"{field_label} must be a 3-letter ISO currency code (e.g. INR, USD).")
    return cleaned


def validate_jurisdiction_code(
    value: str | None,
    *,
    field_label: str = "Jurisdiction code",
    required: bool = True,
) -> str | None:
    """Validate a 2-letter ISO 3166-1 alpha-2 or WIPO ST.3 IP office code."""

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip().upper()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if cleaned not in VALID_IP_JURISDICTION_CODES:
        raise ValueError(
            f"{field_label} must be a valid 2-letter ISO country or WIPO office code "
            "(for example IN, US, EP, WO)."
        )
    return cleaned


def validate_http_url(
    value: str | None,
    *,
    field_label: str = "Source URL",
    required: bool = True,
    max_length: int = 800,
) -> str | None:
    """Validate an HTTP/HTTPS web URL with a real hostname (no bare numbers/symbols)."""

    if value is None:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    cleaned = value.strip()
    if not cleaned:
        if required:
            raise ValueError(f"{field_label} is required.")
        return None
    if _CONTROL_CHAR_RE.search(cleaned) or any(ch.isspace() for ch in cleaned):
        raise ValueError(f"{field_label} must be a valid HTTP or HTTPS URL without spaces.")
    if len(cleaned) > max_length:
        raise ValueError(f"{field_label} must be at most {max_length} characters.")
    parsed = urlsplit(cleaned)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise ValueError(f"{field_label} must use HTTP or HTTPS.")
    try:
        _ = parsed.port
    except ValueError as exc:
        raise ValueError(f"{field_label} has an invalid port number.") from exc
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise ValueError(
            f"{field_label} must include a valid website host (for example https://www.wipo.int/...)."
        )
    if host != "localhost":
        labels = host.split(".")
        if (
            len(labels) < 2
            or not labels[-1].isascii()
            or not labels[-1].isalpha()
            or len(labels[-1]) < 2
            or any(
                not label
                or len(label) > 63
                or not label.isascii()
                or not label[0].isalnum()
                or not label[-1].isalnum()
                or any(not (ch.isalnum() or ch == "-") for ch in label)
                for label in labels
            )
        ):
            raise ValueError(
                f"{field_label} must be a valid HTTP or HTTPS web address "
                "(for example https://www.wipo.int/...)."
            )
    return cleaned

