#!/usr/bin/env python3
"""Fetch every Commons spoken contribution mentioning AI since a date, for all MPs at once.

The Hansard API's memberId filter is unreliable, so this searches the whole House
and the caller matches results on MemberId.

Usage: python3 -I scripts/hansard-ai-since.py 2026-09-01 > hansard_ai.json
Each item keeps MemberId, MemberName, SittingDate, DebateSection,
DebateSectionExtId, ContributionExtId and ContributionText. Build the citation as
https://hansard.parliament.uk/Commons/<YYYY-MM-DD>/debates/<DebateSectionExtId>/<TitleSlug>#contribution-<ContributionExtId>
"""
import json
import sys
import urllib.parse
import urllib.request

TERMS = ["artificial intelligence", "AI", "superintelligence", "superintelligent", "chatbot", "chatbots", "deepfake", "frontier model"]


def main():
    since = sys.argv[1]
    found = {}
    for term in TERMS:
        skip = 0
        while True:
            q = urllib.parse.urlencode({
                "queryParameters.searchTerm": term,
                "queryParameters.startDate": since,
                "queryParameters.house": "Commons",
                "queryParameters.take": 100,
                "queryParameters.skip": skip,
            })
            with urllib.request.urlopen(f"https://hansard-api.parliament.uk/search/contributions/Spoken.json?{q}", timeout=90) as r:
                results = json.load(r).get("Results", [])
            for item in results:
                found[item["ContributionExtId"]] = item
            skip += 100
            if len(results) < 100 or skip > 3000:
                break
    json.dump(list(found.values()), sys.stdout, ensure_ascii=False)
    print(f"{len(found)} contributions since {since}", file=sys.stderr)


if __name__ == "__main__":
    main()
