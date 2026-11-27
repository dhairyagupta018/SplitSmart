from pydantic import BaseModel, Field
from typing import Optional, Literal
from datetime import date

class BudgetCreate(BaseModel):
    group_id: str
    name: str = Field(min_length=1, max_length=100)
    category: str = "all"
    amount_paise: int = Field(gt=0)
    period: Literal["weekly", "monthly", "yearly"] = "monthly"
    starts_on: date
    ends_on: Optional[date] = None

class RecurringCreate(BaseModel):
    group_id: str
    paid_by: str
    title: str = Field(min_length=1, max_length=140)
    category: str = "other"
    amount_paise: int = Field(gt=0)
    frequency: Literal["weekly", "monthly", "quarterly", "yearly"]
    next_due: date
    notes: Optional[str] = None
