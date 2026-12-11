"""Shared field-level input validation helpers across CaseOps API schemas.

Centralizes meaningful-text, legal-name, phone, postal-code, case-identifier,
slug, and strategy-title rules so create, edit, and bulk endpoints reject
numeric-only, symbol-only, or malformed inputs consistently without breaking
legitimate Indian legal names, case citations, or corporate suffixes.
"""

from __future__ import annotations

import re
import unicodedata

# Reject ASCII control chars (except \n, \r, \t for multiline fields).
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_CNR_RE = re.compile(r"^[A-Z]{4}[0-9]{10,14}$|^[A-Z0-9]{8,24}$")
_CASE_NUMBER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\s./()\-:,&'#]{1,119}$")
_INVOICE_PREFIX_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\-_/]{0,23}$")
_SAC_HSN_RE = re.compile(r"^[0-9]{4,8}$")
_PHONE_ALLOWED_RE = re.compile(r"^\+?[0-9][0-9\s\-().]{6,22}[0-9]$")
_POSTAL_INDIA_RE = re.compile(r"^[1-9][0-9]{5}$")
_POSTAL_GENERIC_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\s\-]{2,11}$")
_TEAM_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_STRATEGY_TITLE_ALLOWED_RE = re.compile(r"^[A-Za-z0-9\s.\-/():&',]+$")
_EMAIL_BASIC_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$")

# Ambiguous 2-letter codes that collide between Indian states/courts and ISO countries.
AMBIGUOUS_JURISDICTION_CODES: frozenset[str] = frozenset({"SC", "MH", "TN", "CH"})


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
    """Ensure a text field contains meaningful letters (not numbers/symbols only)."""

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
    return cleaned


def validate_person_or_org_name(
    value: str | None,
    *,
    field_label: str,
    required: bool = False,
    min_length: int = 2,
    max_length: int = 255,
) -> str | None:
    """Validate an individual, firm, or party name."""

    return validate_meaningful_text(
        value,
        field_label=field_label,
        required=required,
        min_length=min_length,
        max_length=max_length,
        allow_multiline=False,
    )


def validate_address_text(
    value: str | None,
    *,
    field_label: str,
    required: bool = False,
    max_length: int = 255,
) -> str | None:
    """Validate street/address text: permits numbers + address punctuation, rejects symbol-only."""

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
    if len(cleaned) > max_length:
        raise ValueError(f"{field_label} must be at most {max_length} characters.")
    if not any(ch.isalnum() for ch in cleaned):
        raise ValueError(f"{field_label} cannot contain only special characters.")
    return cleaned


def validate_phone(
    value: str | None,
    *,
    field_label: str = "Phone",
    required: bool = False,
) -> str | None:
    """Validate international or Indian phone numbers (7-15 digits, no letters)."""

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
    if len(digits) < 7 or len(digits) > 15 or not _PHONE_ALLOWED_RE.match(cleaned):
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
    """Validate Indian eCourts CNR format (alphanumeric, 8-24 chars)."""

    if value is None:
        return None
    cleaned = re.sub(r"[\s\-_./]", "", value.strip().upper())
    if not cleaned:
        return None
    if not _CNR_RE.match(cleaned):
        raise ValueError(
            "CNR number must be 8 to 24 alphanumeric characters (e.g. DLHC010317282019)."
        )
    return cleaned


def validate_case_number(value: str | None, *, field_label: str = "Case number") -> str | None:
    """Validate court case number or temporary e-case number."""

    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not _CASE_NUMBER_RE.match(cleaned) or not any(ch.isalnum() for ch in cleaned):
        raise ValueError(
            f"{field_label} must contain letters or digits and permitted separators "
            "(/, -, ., (, ))."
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
    if not _EMAIL_BASIC_RE.match(cleaned):
        raise ValueError(f"Enter a valid {field_label.lower()} address.")
    return cleaned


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
            raise ValueError(
                f"Jurisdiction '{item}' must be a valid jurisdiction or country name."
            )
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
