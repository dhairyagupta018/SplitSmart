
import base64
import hashlib
import json
import re
from datetime import date
from typing import Any

import httpx
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    UploadFile,
)
from pydantic import BaseModel, Field

from backend.auth import AuthContext, require_user
from backend.config import settings


router = APIRouter(prefix="/api", tags=["AI and Bill Scanning"])

# Updated Gemini model
MODEL = "gemini-3.8-flash"

GEMINI_URL = (
    f"https://generativelanguage.googleapis.com/v1beta/"
    f"models/{MODEL}:generateContent"
)


class ExpenseParseRequest(BaseModel):
    message: str = Field(min_length=2, max_length=4000)


def _extract_text(payload: dict[str, Any]) -> str:
    try:
        text = "".join(
            part.get("text", "")
            for part in payload["candidates"][0]["content"]["parts"]
            if isinstance(part, dict)
        ).strip()

        if not text:
            raise ValueError("Empty Gemini response")

        return text

    except (KeyError, IndexError, TypeError, ValueError):
        raise HTTPException(
            status_code=502,
            detail="Gemini returned an empty or unexpected response."
        )


def _parse_json(text: str) -> dict[str, Any]:
    cleaned = re.sub(
        r"^```(?:json)?\s*|\s*```$",
        "",
        text.strip(),
        flags=re.I
    ).strip()

    try:
        value = json.loads(cleaned)

    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, flags=re.S)

        if not match:
            return {
                "summary": cleaned,
                "proposed_expense": None,
                "needs_clarification": True
            }

        try:
            value = json.loads(match.group(0))

        except json.JSONDecodeError:
            return {
                "summary": cleaned,
                "proposed_expense": None,
                "needs_clarification": True
            }

    if isinstance(value, dict):
        return value

    return {
        "summary": text,
        "proposed_expense": None,
        "needs_clarification": True
    }


async def _gemini(parts: list[dict[str, Any]]) -> str:
    if not settings.gemini_api_key:
        raise HTTPException(
            status_code=503,
            detail="Gemini is not configured. Add GEMINI_API_KEY to backend .env."
        )

    body = {
        "contents": [
            {
                "role": "user",
                "parts": parts
            }
        ],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json"
        }
    }

    try:
        async with httpx.AsyncClient(timeout=75) as client:
            response = await client.post(
                GEMINI_URL,
                params={"key": settings.gemini_api_key},
                json=body
            )

        if response.is_error:
            detail = "Gemini request failed."

            try:
                detail = response.json().get(
                    "error", {}
                ).get("message", detail)
            except Exception:
                pass

            raise HTTPException(
                status_code=502,
                detail=detail
            )

        return _extract_text(response.json())

    except HTTPException:
        raise

    except httpx.TimeoutException:
        raise HTTPException(
            status_code=504,
            detail="Gemini took too long to respond. Please try again."
        )

    except httpx.HTTPError:
        raise HTTPException(
            status_code=502,
            detail="Could not connect to Gemini."
        )


# ==========================================================
# AI EXPENSE PARSER
# ==========================================================

@router.post("/ai/expense-parse")
async def parse_expense(
    payload: ExpenseParseRequest,
    ctx: AuthContext = Depends(require_user)
):
    prompt = f"""
You are an expense-entry assistant for SplitSmart.

Interpret the user's message, which may be English,
Hindi, or Roman Hinglish.

Do not save anything.
Do not claim that anything was saved.
Do not calculate group balances.

Return JSON only with this exact shape:

{{
  "summary": "short natural-language interpretation",
  "intent": "create_expense | personal_owed_to_me | personal_i_owe | unclear",
  "proposed_expense": {{
    "title": "short title or null",
    "amount_rupees": number or null,
    "category": "food | electricity | laundry | rent | groceries | transport | shopping | other",
    "payer_reference": "person name or me or null",
    "participants": ["names if explicitly stated"],
    "split_type": "equal | custom | unknown",
    "date_text": "date phrase or today or null",
    "notes": "optional details or null"
  }},
  "needs_clarification": true or false,
  "clarification_question": "question or null"
}}

Do not infer missing amounts, people, group membership,
or split instructions.

If essential information is missing,
set needs_clarification true.

Authenticated account ID (context only): {ctx.user_id}

User message: {payload.message}
"""

    text = await _gemini([
        {"text": prompt}
    ])

    result = _parse_json(text)

    result["saved"] = False

    result["notice"] = (
        "Preview only. Confirm details in the expense form before saving."
    )

    return result


# ==========================================================
# BILL SCANNER
# ==========================================================

@router.post("/bills/scan")
async def scan_bill(
    file: UploadFile = File(...),
    group_id: str = Form(...),
    ctx: AuthContext = Depends(require_user)
):
    # ------------------------------------------------------
    # FILE VALIDATION
    # ------------------------------------------------------

    allowed = {
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/pdf"
    }

    if file.content_type not in allowed:
        raise HTTPException(
            status_code=415,
            detail="Upload a JPG, PNG, WEBP or PDF receipt."
        )

    data = await file.read()

    if not data:
        raise HTTPException(
            status_code=400,
            detail="The uploaded file is empty."
        )

    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="The receipt must be smaller than 10 MB."
        )

    file_hash = hashlib.sha256(data).hexdigest()

    # ------------------------------------------------------
    # GROUP MEMBERSHIP AND DUPLICATE CHECK
    # ------------------------------------------------------

    stage = "checking group membership"

    try:
        membership_response = (
            ctx.client.table("group_members")
            .select("id")
            .eq("group_id", group_id)
            .eq("user_id", ctx.user_id)
            .limit(1)
            .execute()
        )

        if membership_response is None:
            raise RuntimeError(
                "Supabase returned an empty group membership response."
            )

        membership_data = membership_response.data or []

        if not membership_data:
            raise HTTPException(
                status_code=403,
                detail=(
                    "You must be a member of the selected group "
                    "to scan a receipt."
                )
            )

        # Duplicate check
        stage = "checking duplicate receipt"

        duplicate_response = (
            ctx.client.table("bill_receipts")
            .select(
                "id,merchant,invoice_number,total_paise,created_at"
            )
            .eq("group_id", group_id)
            .eq("file_sha256", file_hash)
            .limit(1)
            .execute()
        )

        if duplicate_response is None:
            raise RuntimeError(
                "Supabase returned no duplicate-check response."
            )

        duplicate_rows = duplicate_response.data or []

        if duplicate_rows:
            return {
                "duplicate": True,
                "duplicate_receipt": duplicate_rows[0],
                "saved": False,
                "notice": (
                    "This exact receipt file was already scanned "
                    "in this group."
                )
            }

    except HTTPException:
        raise

    except Exception as exc:
        print(f"BILL SCAN DATABASE ERROR at stage: {stage}")
        print(f"Error type: {type(exc).__name__}")
        print(f"Error details: {repr(exc)}")

        raise HTTPException(
            status_code=500,
            detail=(
                f"Database error during {stage}: "
                f"{type(exc).__name__}: {str(exc)[:250]}"
            )
        )

    # ------------------------------------------------------
    # GEMINI RECEIPT EXTRACTION
    # ------------------------------------------------------

    encoded = base64.b64encode(data).decode("ascii")

    prompt = """
Extract the receipt information.

Return JSON only:

{
  "merchant": string or null,
  "invoice_number": string or null,
  "date": string or null,
  "time": string or null,

  "items": [
    {
      "name": string,
      "quantity": number or null,
      "unit_price": number or null,
      "total": number or null
    }
  ],

  "subtotal": number or null,
  "tax": number or null,
  "discount": number or null,
  "service_charge": number or null,
  "total": number or null,
  "payment_method": string or null,
  "currency": "INR or detected currency",
  "uncertain_fields": ["field names needing manual review"]
}

Read visible text only.

Do not invent values.

Numeric amounts must be decimal currency units,
not paise.

If a value is not visible, return null.
"""

    text = await _gemini([
        {"text": prompt},
        {
            "inline_data": {
                "mime_type": file.content_type,
                "data": encoded
            }
        }
    ])

    result = _parse_json(text)

    # ------------------------------------------------------
    # CONVERT TOTAL TO PAISE
    # ------------------------------------------------------

    total_paise = None

    try:
        if result.get("total") is not None:
            total_paise = round(
                float(result["total"]) * 100
            )

    except (TypeError, ValueError):
        total_paise = None

    # ------------------------------------------------------
    # NORMALIZE RECEIPT DATE
    # ------------------------------------------------------

    receipt_date = None

    try:
        if result.get("date"):
            receipt_date = date.fromisoformat(
                str(result["date"])[:10]
            ).isoformat()

    except ValueError:
        receipt_date = None

    # ------------------------------------------------------
    # SAVE RECEIPT METADATA
    # ------------------------------------------------------

    receipt_row = {
        "group_id": group_id,
        "created_by": ctx.user_id,
        "file_sha256": file_hash,
        "merchant": result.get("merchant"),
        "invoice_number": result.get("invoice_number"),
        "receipt_date": receipt_date,
        "total_paise": total_paise,
        "extracted_data": result
    }

    try:
        insert_response = (
            ctx.client.table("bill_receipts")
            .insert(receipt_row)
            .execute()
        )

        if insert_response is None:
            raise RuntimeError(
                "Supabase returned an empty receipt insertion response."
            )

    except Exception as exc:
        message = str(exc).lower()

        if "duplicate" in message or "unique" in message:
            return {
                "duplicate": True,
                "saved": False,
                "notice": (
                    "A receipt with this file or invoice number "
                    "is already recorded in this group."
                )
            }

        print("BILL RECEIPT INSERT ERROR")
        print(f"Error type: {type(exc).__name__}")
        print(f"Error details: {repr(exc)}")

        raise HTTPException(
            status_code=500,
            detail=(
                "Receipt was scanned but its duplicate-check "
                "record could not be saved: "
                f"{type(exc).__name__}: {str(exc)[:250]}"
            )
        )

    # ------------------------------------------------------
    # RETURN RESULT
    # ------------------------------------------------------

    result["duplicate"] = False
    result["saved"] = False

    result["notice"] = (
        "Receipt details were extracted and its fingerprint "
        "was recorded for duplicate detection. Verify the values; "
        "no expense was created."
    )

    return result
