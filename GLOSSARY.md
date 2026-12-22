# Resume Analyzer

Shows a job seeker what an applicant tracking system would make of their resume PDF.

## Language

**Generic ATS**:
The single, typical applicant tracking system this project models. It stands for no named vendor, and we never claim to reproduce one.
_Avoid_: Workday view, Greenhouse view, ATS simulator

**Resume**:
The one PDF a User currently has in the system. A User has at most one at a time.
_Avoid_: CV, document, file

**User**:
A person who has signed up and can upload a Resume.
_Avoid_: Candidate, applicant, customer

**Analysis**:
Everything derived from one Resume: its Extracted Text, Parsed Profile and Findings.
_Avoid_: Report, scan, score

**Extracted Text**:
The raw text a machine reads out of a Resume, in the order it reads it, mistakes included.
_Avoid_: Plain text, content, OCR

**Parsed Profile**:
The structured fields a Generic ATS would fill in from the Extracted Text, such as name, email, jobs and skills.
_Avoid_: Candidate record, parsed resume

**Finding**:
One specific problem in how a Resume is read, with its cause and a severity. Findings are ranked by severity and never combined into an overall score.
_Avoid_: Issue, error, score, tip

**Sample Analysis**:
An Analysis of a made-up resume, shown publicly to people who haven't signed in.
_Avoid_: Demo, example report

**Outage**:
A period when the app can't be reached or doesn't answer in time. An error inside a running app is not an Outage.
_Avoid_: Downtime, crash, failure
