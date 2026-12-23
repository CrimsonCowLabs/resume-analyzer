import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { analyse, type Analysis, type FindingType } from "../analysis";
import { analysisOfDrawing, analysisWith } from "./support/draw-resume";

const types = ({ findings }: Analysis) => findings.map(({ type }) => type);

const findingOf = ({ findings }: Analysis, type: FindingType) =>
  findings.find((finding) => finding.type === type);

const found = (value: string) => ({ status: "found", value });
const uncertain = (value: string, reason = /\w.*\.$/) => ({
  status: "uncertain",
  value,
  reason: expect.stringMatching(reason),
});
const missing = { status: "missing" };

/** Analyses a resume with ordinary contact details and these lines after them. */
const withBody = (...body: string[]) => analysisWith({ body });

const workIn = async (...lines: string[]) =>
  (await withBody("Experience", ...lines)).parsedProfile.work;

const educationIn = async (...lines: string[]) =>
  (await withBody("Education", ...lines)).parsedProfile.education;

const skillsIn = async (...lines: string[]) =>
  (await withBody("Skills", ...lines)).parsedProfile.skills;

test("a clean resume has work, education and skills, and no Findings", async () => {
  const result = await analyse(await readFile("tests/fixtures/clean-resume.pdf"));
  if (!result.ok) throw new Error(result.rejection);
  const { parsedProfile, findings, seemsEnglish } = result.analysis;

  expect(parsedProfile.work).toEqual([
    {
      title: found("Warehouse Lead"),
      employer: found("Example Goods"),
      startDate: found("March 2019"),
      endDate: found("June 2023"),
      description: found(
        "Ran a team of 12 across two shifts\nCut picking mistakes by a third with a new labelling system\nTrained 20 new starters in forklift safety",
      ),
    },
    {
      title: found("Stock Assistant"),
      employer: found("Sample Stores"),
      startDate: found("May 2016"),
      endDate: found("February 2019"),
      description: found(
        "Counted and recorded stock for 4,000 products\nPlanned weekly deliveries with three suppliers",
      ),
    },
  ]);
  expect(parsedProfile.education).toEqual([
    {
      school: found("Placeholder College"),
      degree: found("Diploma in Logistics"),
      dates: found("2014 to 2016"),
    },
  ]);
  expect(parsedProfile.skills).toEqual(
    ["Scheduling", "Forklift", "Stock control", "Spreadsheets"].map(found),
  );
  expect(parsedProfile.otherSections).toEqual([]);
  expect(seemsEnglish).toBe(true);
  expect(findings).toEqual([]);
});

test.describe("job dates", () => {
  for (const [line, start, end] of [
    ["Jan 2020 \u2013 Present", "Jan 2020", "Present"],
    ["January 2020 - Current", "January 2020", "Current"],
    ["Sept. 2019 \u2014 Oct. 2021", "Sept. 2019", "Oct. 2021"],
    ["01/2020 - 03/2021", "01/2020", "03/2021"],
    ["05.2016 - 02.2019", "05.2016", "02.2019"],
    ["2020-01 to 2021-06", "2020-01", "2021-06"],
    ["2020-01-15 to 2021-06-30", "2020-01-15", "2021-06-30"],
    ["2019 to 2021", "2019", "2021"],
    ["2019-2021", "2019", "2021"],
    ["(2019 \u2013 now)", "2019", "now"],
    ["Summer 2020 \u2013 Fall 2021", "Summer 2020", "Fall 2021"],
    ["1 March 2019 until 30 June 2023", "1 March 2019", "30 June 2023"],
    ["March 1, 2019 through June 30, 2023", "March 1, 2019", "June 30, 2023"],
    ["25/12/2019 - 31/01/2021", "25/12/2019", "31/01/2021"],
    ["MARCH 2019 \u2013 JUNE 2023", "MARCH 2019", "JUNE 2023"],
  ] as const) {
    test(`are found in "${line}", as they are written`, async () => {
      for (const lines of [
        [`Warehouse Lead, Example Goods, ${line}`, "Ran a team of 12."],
        ["Warehouse Lead", "Example Goods", line, "Ran a team of 12."],
        [line, "Warehouse Lead", "Example Goods", "Ran a team of 12."],
      ]) {
        const analysis = await withBody("Experience", ...lines);

        expect(analysis.parsedProfile.work).toEqual([
          {
            title: found("Warehouse Lead"),
            employer: found("Example Goods"),
            startDate: found(start),
            endDate: found(end),
            description: found("Ran a team of 12."),
          },
        ]);
        expect(analysis.findings).toEqual([]);
      }
    });
  }

  for (const [line, start, end] of [
    ["03/04/2020 - 05/06/2021", uncertain("03/04/2020", /day/), uncertain("05/06/2021")],
    ["Jan '20 \u2013 Mar '21", uncertain("Jan '20", /two digits/), uncertain("Mar '21")],
    ["01/19 - 03/21", uncertain("01/19"), uncertain("03/21")],
    ["2019\u201321", found("2019"), uncertain("21")],
    ["Jan \u2013 Mar 2020", uncertain("Jan", /year/), found("Mar 2020")],
    ["May \u2013 August", uncertain("May"), uncertain("August")],
    ["June 2023 \u2013 March 2019", uncertain("June 2023", /before/), uncertain("March 2019")],
    ["14/2019 \u2013 2021", uncertain("14/2019"), found("2021")],
    ["March 2019 \u2013", found("March 2019"), missing],
    ["2020", uncertain("2020", /only one date/i), missing],
    ["20XX \u2013 20XX", missing, missing],
  ] as const) {
    test(`are marked in "${line}", and reported`, async () => {
      const analysis = await withBody(
        "Experience",
        "Warehouse Lead, Example Goods",
        line,
        "Ran a team of 12.",
      );

      expect(analysis.parsedProfile.work).toHaveLength(1);
      expect(analysis.parsedProfile.work[0]).toMatchObject({
        title: found("Warehouse Lead"),
        startDate: start,
        endDate: end,
      });
      expect(types(analysis)).toEqual(["job-dates"]);
    });
  }

  test("can be split by a line break after the dash", async () => {
    const [job] = await workIn(
      "March 2019 \u2013",
      "Present",
      "Warehouse Lead",
      "Example Goods",
      "Ran a team of 12.",
    );

    expect(job).toMatchObject({
      title: found("Warehouse Lead"),
      startDate: found("March 2019"),
      endDate: found("Present"),
      description: found("Ran a team of 12."),
    });
  });

  test("in a sentence don't start another job", async () => {
    const jobs = await workIn(
      "Warehouse Lead, Example Goods, 2016 to 2023",
      "Grew the night shift from 2019 to 2021",
      "\u2022 Moved to a new site, 2020 - 2021",
      "Won Employee of the Year 2020",
    );

    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.description).toEqual(
      found(
        "Grew the night shift from 2019 to 2021\n\u2022 Moved to a new site, 2020 - 2021\nWon Employee of the Year 2020",
      ),
    );
  });

  test("are reported once, with every job that lacks them and where", async () => {
    const analysis = await withBody(
      "Experience",
      "Warehouse Lead, Example Goods, March 2019 - Present",
      "Ran a team of 12.",
      "Stock Assistant, Sample Stores",
      "Counted stock.",
      "Delivery Driver, Placeholder Vans, 03/04/2015 - 2016",
      "Drove a van.",
    );

    expect(analysis.parsedProfile.work).toHaveLength(3);
    expect(types(analysis)).toEqual(["job-dates"]);
    expect(findingOf(analysis, "job-dates")).toMatchObject({
      severity: "warning",
      likelyCause: expect.stringMatching(/\w/),
      fix: expect.stringContaining("March 2019"),
      location: { page: 1, region: { x: expect.any(Number) } },
    });
    const { evidence, location } = findingOf(analysis, "job-dates")!;
    expect(evidence).toContain("Stock Assistant");
    expect(evidence).toContain("03/04/2015");
    expect(evidence).not.toContain("Warehouse Lead");
    // It points at the first of them, which is the 9th line of the page.
    expect(location!.region!.y).toBeGreaterThan(0.2);
    expect(location!.region!.height).toBeLessThan(0.03);
  });
});

test.describe("jobs", () => {
  for (const [name, header] of [
    ["the employer first", ["Example Goods Ltd", "Warehouse Lead | March 2019 - June 2023"]],
    ["at", ["Warehouse Lead at Example Goods Ltd", "March 2019 - June 2023"]],
    ["dashes", ["Example Goods Ltd - Warehouse Lead", "March 2019 - June 2023"]],
    ["places", ["Warehouse Lead | Springfield, IL", "Example Goods Ltd, Springfield, IL | March 2019 - June 2023"]],
    ["dates above the employer", ["Warehouse Lead", "March 2019 - June 2023", "Example Goods Ltd"]],
  ] as const) {
    test(`are read with ${name}`, async () => {
      expect(await workIn(...header, "Ran a team of 12.")).toEqual([
        {
          title: found("Warehouse Lead"),
          employer: found("Example Goods Ltd"),
          startDate: found("March 2019"),
          endDate: found("June 2023"),
          description: found("Ran a team of 12."),
        },
      ]);
    });
  }

  test("have an uncertain employer and title when either could be either", async () => {
    const [job] = await workIn("Placeholder", "Night Shift", "2019 - 2021", "Ran a team.");

    expect(job).toMatchObject({
      title: uncertain("Placeholder", /which/),
      employer: uncertain("Night Shift", /which/),
    });
  });

  test("have what is missing marked", async () => {
    expect(await workIn("Warehouse Lead", "2019 - 2021")).toEqual([
      {
        title: found("Warehouse Lead"),
        employer: missing,
        startDate: found("2019"),
        endDate: found("2021"),
        description: missing,
      },
    ]);
  });

  test("at one employer keep it, but not as certain", async () => {
    const jobs = await workIn(
      "Example Goods",
      "Warehouse Lead, 2021 - Present",
      "\u2022 Ran a team of 12",
      "Stock Assistant, 2019 - 2021",
      "\u2022 Counted stock",
    );

    expect(jobs).toMatchObject([
      { title: found("Warehouse Lead"), employer: found("Example Goods") },
      { title: found("Stock Assistant"), employer: uncertain("Example Goods", /above/) },
    ]);
  });

  test("at one employer with dates of its own are not a job more", async () => {
    const jobs = await workIn(
      "Example Goods, 2019 - Present",
      "Warehouse Lead, 2021 - Present",
      "\u2022 Ran a team of 12",
      "Stock Assistant, 2019 - 2021",
      "\u2022 Counted stock",
    );

    expect(jobs).toMatchObject([
      { title: found("Warehouse Lead"), employer: found("Example Goods") },
      { title: found("Stock Assistant"), employer: uncertain("Example Goods") },
    ]);
  });

  test("have dates aligned to the right, and bullets that wrap", async () => {
    const { parsedProfile, findings } = await analysisOfDrawing((doc) => {
      doc.fontSize(24).text("Jo Sample").fontSize(11);
      doc.text("(555) 010-0199 | jo@example.com").text("EXPERIENCE");
      for (const [title, employer, dates] of [
        ["Warehouse Lead", "Example Goods", "Mar 2019 \u2013 Present"],
        ["Stock Assistant", "Sample Stores", "2016 \u2013 2019"],
      ] as const) {
        const { y } = doc;
        doc.font("Helvetica-Bold").text(title, 60, y);
        doc.text(dates, 60, y, { align: "right" });
        doc.font("Helvetica").text(employer);
        doc.text("\u2022 Planned deliveries from all three of our suppliers and");
        doc.text("checked every one of them when it arrived");
      }
    });

    const description = found(
      "\u2022 Planned deliveries from all three of our suppliers and\nchecked every one of them when it arrived",
    );
    expect(parsedProfile.work).toEqual([
      {
        title: found("Warehouse Lead"),
        employer: found("Example Goods"),
        startDate: found("Mar 2019"),
        endDate: found("Present"),
        description,
      },
      {
        title: found("Stock Assistant"),
        employer: found("Sample Stores"),
        startDate: found("2016"),
        endDate: found("2019"),
        description,
      },
    ]);
    expect(findings).toEqual([]);
  });

  test("continue on the next page, without page headers and footers", async () => {
    const { parsedProfile } = await analysisOfDrawing((doc) => {
      doc.page.margins.bottom = 0;
      doc.fontSize(24).text("Jo Sample").fontSize(11).text("jo@example.com");
      doc.text("Experience");
      doc.text("Warehouse Lead, Example Goods, 2019 - 2023");
      doc.text("Ran a team of 12.").text("Page 1 of 2", 60, 760);
      doc.addPage();
      doc.page.margins.bottom = 0;
      doc.text("Jo Sample - jo@example.com", 60, 30);
      doc.text("Trained 20 new starters.", 60, 72);
      doc.text("Stock Assistant, Sample Stores, 2016 - 2019");
      doc.text("2", 60, 760);
    });

    expect(parsedProfile.work).toMatchObject([
      { description: found("Ran a team of 12.\nTrained 20 new starters.") },
      { title: found("Stock Assistant"), description: missing },
    ]);
  });
});

test("a job without dates is told from the one before", async () => {
  expect(
    await workIn(
      "Warehouse Lead",
      "Example Goods",
      "Ran a team.",
      "Stock Assistant",
      "Sample Stores",
      "Counted stock.",
    ),
  ).toMatchObject([
    { employer: found("Example Goods"), description: found("Ran a team.") },
    { employer: found("Sample Stores"), description: found("Counted stock.") },
  ]);
});

test("a job since a date is a current one", async () => {
  const analysis = await withBody("Experience", "Nurse, Sampletown Hospital, since March 2018");

  expect(analysis.parsedProfile.work).toMatchObject([
    { employer: found("Sampletown Hospital"), startDate: found("March 2018"), endDate: missing },
  ]);
  expect(analysis.findings).toEqual([]);
});

test.describe("an employer", () => {
  for (const [lines, title, employer] of [
    [["Analyst, Placeholder Sachs, New York, NY, 2019 - 2022"], "Analyst", "Placeholder Sachs"],
    [["Analyst | 2019 - 2022", "Placeholder Sachs, New York, NY"], "Analyst", "Placeholder Sachs"],
    [["Analyst, Placeholder Sachs, Washington, DC, 2019 - 2022"], "Analyst", "Placeholder Sachs"],
    [["Teaching Assistant, University of Example at Sampletown, 2017 - 2019"], "Teaching Assistant", "University of Example at Sampletown"],
    [["Owner / Operator, Jo's Diner, 2017 - 2019"], "Owner / Operator", "Jo's Diner"],
    [["Software Engineer, Payments 2015 - 2018", "Placeholder", "\u2022 Built a queue"], "Software Engineer, Payments", "Placeholder"],
    [["Account Executive, Enterprise 2015 - 2018", "Placeholder, San Francisco, CA", "Sold things."], "Account Executive, Enterprise", "Placeholder"],
  ] as const) {
    test(`is read from "${lines.join(" / ")}"`, async () => {
      expect(await workIn(...lines)).toMatchObject([
        { title: found(title), employer: found(employer) },
      ]);
    });
  }

  test("is uncertain when the next line could be it too", async () => {
    expect(
      await workIn("Software Engineer, Payments 2015 - 2018", "Placeholder", "Built a queue."),
    ).toMatchObject([
      { title: found("Software Engineer"), employer: uncertain("Payments", /next line/) },
    ]);
  });

  test("is uncertain when it could be a place", async () => {
    expect(await workIn("Analyst, Placeholder, UK, 2019 - 2022")).toMatchObject([
      { title: found("Analyst"), employer: uncertain("Placeholder", /place/) },
    ]);
  });
});

test("words that look like verbs can start a title", async () => {
  expect(
    await workIn("Registered Nurse | Sampletown Hospital | 06/2019 - Current"),
  ).toMatchObject([
    { title: found("Registered Nurse"), employer: found("Sampletown Hospital") },
  ]);
});

test.describe("headings", () => {
  for (const heading of [
    "Experience",
    "WORK EXPERIENCE",
    "Professional Experience:",
    "Employment History",
    "E X P E R I E N C E",
    "W O R K   E X P E R I E N C E",
    "Relevant Work Experience",
    "Work",
    "Internships",
  ]) {
    test(`"${heading}" starts work`, async () => {
      const analysis = await withBody(
        heading,
        "Warehouse Lead, Example Goods, 2019 - 2021",
      );

      expect(analysis.parsedProfile.work).toHaveLength(1);
      expect(analysis.findings).toEqual([]);
    });
  }

  for (const [heading, line] of [
    ["Education & Training", "Placeholder College"],
    ["ACADEMIC BACKGROUND", "Placeholder College"],
    ["Core Competencies", "Forklift"],
    ["Technical Skills and Tools", "Forklift"],
  ] as const) {
    test(`"${heading}" is enough on its own`, async () => {
      const analysis = await withBody(heading, line);
      const { education, skills } = analysis.parsedProfile;

      expect(education.length + skills.length).toBe(1);
      // A student with no jobs, for instance, isn't told that anything is wrong.
      expect(analysis.findings).toEqual([]);
    });
  }

  test("none of work, education or skills is reported", async () => {
    const analysis = await withBody(
      "Where I have been",
      "Warehouse Lead, Example Goods, 2019 - 2021",
      "My experience includes forklifts and scheduling.",
      "Interests",
      "Chess",
    );

    expect(analysis.parsedProfile).toMatchObject({
      work: [],
      education: [],
      skills: [],
    });
    expect(analysis.findings).toEqual([
      {
        type: "no-section-heading",
        severity: "warning",
        title: "No work, education or skills heading recognised",
        evidence: expect.stringMatching(/\w/),
        likelyCause: expect.stringMatching(/\w/),
        fix: expect.stringContaining("Experience"),
      },
    ]);
  });

  test("inside a job don't end it", async () => {
    const jobs = await workIn(
      "Warehouse Lead, Example Goods, 2019 - 2021",
      "Key achievements:",
      "\u2022 Halved picking mistakes",
      "Stock Assistant, Sample Stores, 2016 - 2019",
    );

    expect(jobs).toHaveLength(2);
    expect(jobs[0]?.description).toEqual(
      found("Key achievements:\n\u2022 Halved picking mistakes"),
    );
  });
});

test.describe("education", () => {
  test("has a school, degree and dates in any order", async () => {
    for (const lines of [
      ["University of Example, Springfield, IL", "BSc in Biology", "Sept 2014 - June 2018"],
      ["BSc in Biology, University of Example, Sept 2014 - June 2018"],
      ["Sept 2014 - June 2018", "University of Example", "BSc in Biology", "GPA: 3.8"],
    ]) {
      expect(await educationIn(...lines)).toEqual([
        {
          school: found("University of Example"),
          degree: found("BSc in Biology"),
          dates: found("Sept 2014 - June 2018"),
        },
      ]);
    }
  });

  test("lists several, with one date each", async () => {
    expect(
      await educationIn(
        "Master of Science in Logistics",
        "University of Example",
        "Graduated May 2020",
        "Relevant coursework: Statistics, Planning",
        "Dean's List, 2019",
        "Bachelor of Arts, Placeholder College, 2018",
        "Sampletown High School",
      ),
    ).toEqual([
      {
        school: found("University of Example"),
        degree: found("Master of Science in Logistics"),
        dates: found("May 2020"),
      },
      {
        school: found("Placeholder College"),
        degree: found("Bachelor of Arts"),
        dates: found("2018"),
      },
      { school: found("Sampletown High School"), degree: missing, dates: missing },
    ]);
  });

  for (const [lines, ...expected] of [
    [["Placeholder Business School, New York, NY", "MBA, 2016"], ["Placeholder Business School", "MBA", "2016"]],
    [["University of Example at Sampletown", "BA History, 2016"], ["University of Example at Sampletown", "BA History", "2016"]],
    [["University of Example - Sampletown", "BA History, GPA 3.8, 2016"], ["University of Example - Sampletown", "BA History", "2016"]],
    [["University of Example", "BA History", "Honors: cum laude", "Minor: Economics", "Major GPA: 3.9", "Sample College", "BA Art"], ["University of Example", "BA History"], ["Sample College", "BA Art"]],
    [["Bachelor of Science in Nursing from Example State University, 2015"], ["Example State University", "Bachelor of Science in Nursing", "2015"]],
    [["Bachelor of Science in Biology with Honors 2015", "Example State University"], ["Example State University", "Bachelor of Science in Biology with Honors", "2015"]],
  ] as [string[], ...string[][]][]) {
    test(`is read from "${lines.join(" / ")}"`, async () => {
      expect(await educationIn(...lines)).toEqual(
        expected.map(([school, degree, dates]) => ({
          school: found(school!),
          degree: found(degree!),
          dates: dates ? found(dates) : missing,
        })),
      );
    });
  }

  test("keeps schools whose names don't say so with their degrees", async () => {
    const expected = [
      { school: uncertain("Example Tech"), degree: found("M.S. Robotics"), dates: found("2020") },
      { school: uncertain("Sample Tech"), degree: found("B.S. Physics"), dates: found("2018") },
    ];
    for (const lines of [
      ["M.S. Robotics 2020", "Example Tech", "B.S. Physics 2018", "Sample Tech"],
      ["Example Tech 2020", "M.S. Robotics", "Sample Tech 2018", "B.S. Physics"],
      ["M.S. Robotics, Example Tech, 2020", "B.S. Physics, Sample Tech, 2018"],
    ]) {
      expect(await educationIn(...lines)).toEqual(expected);
    }
  });

  test("lists each degree at one school, which only the first surely has", async () => {
    expect(
      await educationIn(
        "University of Example, 2012 - 2018",
        "Master of Arts, History, 2018",
        "Bachelor of Arts, History, 2016",
      ),
    ).toEqual([
      {
        school: found("University of Example"),
        degree: found("Master of Arts, History"),
        dates: found("2018"),
      },
      {
        school: uncertain("University of Example", /above/),
        degree: found("Bachelor of Arts, History"),
        dates: found("2016"),
      },
    ]);
  });

  test("isn't confused by places that look like schools or degrees", async () => {
    for (const place of ["Cambridge, MA", "College Station, TX"]) {
      const { parsedProfile } = await withBody(
        "Experience",
        `Research Assistant | ${place}`,
        "University of Example | 2016 - 2018",
        "Education",
        `University of Example | ${place}`,
        "BSN, 2016",
      );

      expect(parsedProfile.work).toMatchObject([
        { title: found("Research Assistant"), employer: found("University of Example") },
      ]);
      expect(parsedProfile.education).toEqual([
        {
          school: found("University of Example"),
          degree: found("BSN"),
          dates: found("2016"),
        },
      ]);
    }
  });

  test("shares its heading with certifications, and loses none", async () => {
    const { parsedProfile } = await withBody(
      "Education & Certifications",
      "BA History, University of Example, 2016",
      "Forklift licence",
    );

    expect(parsedProfile.education).toHaveLength(1);
    expect(parsedProfile.otherSections).toEqual([
      {
        heading: "Education & Certifications",
        text: found("BA History, University of Example, 2016\nForklift licence"),
      },
    ]);
  });

  test("marks what isn't clear", async () => {
    expect(await educationIn("Placeholder, BA History, 03/04/2018")).toEqual([
      {
        school: uncertain("Placeholder"),
        degree: found("BA History"),
        dates: uncertain("03/04/2018"),
      },
    ]);
  });
});

test.describe("skills", () => {
  const expected = ["Scheduling", "CI/CD", "Cloud (AWS, GCP)", "Stock control"].map(found);

  for (const [name, lines] of [
    ["commas", ["Scheduling, CI/CD, Cloud (AWS, GCP), Stock control"]],
    ["pipes", ["Scheduling | CI/CD | Cloud (AWS, GCP) | Stock control"]],
    ["bullets on one line", ["Scheduling \u2022 CI/CD \u2022 Cloud (AWS, GCP) \u2022 Stock control"]],
    ["bullets", ["\u2022 Scheduling", "\u2022 CI/CD", "- Cloud (AWS, GCP)", "- Stock control"]],
    ["lines", ["Scheduling", "CI/CD", "Cloud (AWS, GCP)", "Stock control"]],
    ["labels", ["Planning: Scheduling, CI/CD", "Tools: Cloud (AWS, GCP); Stock control"]],
  ] as const) {
    test(`are separated by ${name}`, async () => {
      expect(await skillsIn(...lines)).toEqual(expected);
    });
  }

  test("are read from a line that starts with the heading", async () => {
    const { parsedProfile } = await withBody(
      "Experience",
      "Warehouse Lead, Example Goods, 2019 - 2021",
      "Skills: Scheduling, Forklift",
      "Education",
      "Placeholder College",
    );

    expect(parsedProfile.skills).toEqual(["Scheduling", "Forklift"].map(found));
    expect(parsedProfile.work[0]?.description).toEqual(missing);
  });

  test("are separated by columns", async () => {
    const { parsedProfile } = await analysisOfDrawing((doc) => {
      doc.text("Skills");
      const { y } = doc;
      doc.text("Stock control", 60, y).text("Forklift", 260, y);
    });

    expect(parsedProfile.skills).toEqual(["Stock control", "Forklift"].map(found));
  });

  test("are told from interests", async () => {
    const { parsedProfile } = await withBody(
      "Skills & Interests",
      "Forklift, Running",
      "Interests: Chess, Hiking",
    );

    expect(parsedProfile.skills).toEqual([
      uncertain("Forklift", /heading/),
      uncertain("Running", /heading/),
    ]);
    expect(parsedProfile.otherSections).toEqual([
      { heading: "Interests", text: found("Chess, Hiking") },
    ]);
  });

  test("are uncertain when split over two lines or a whole sentence", async () => {
    expect(
      await skillsIn(
        "Scheduling, Forklift, stock",
        "control, Spreadsheets",
        "I am very good at working with other people",
      ),
    ).toEqual([
      found("Scheduling"),
      found("Forklift"),
      uncertain("stock\ncontrol", /two lines/),
      found("Spreadsheets"),
      uncertain("I am very good at working with other people", /sentence/),
    ]);
  });
});

test("other sections appear as plain text", async () => {
  const { parsedProfile, findings } = await withBody(
    "Professional Summary",
    "I run warehouses.",
    "They run well.",
    "Experience",
    "Warehouse Lead, Example Goods, 2019 - 2021",
    "Certifications",
    "Forklift licence, 2018",
    "References",
  );

  expect(parsedProfile.otherSections).toEqual([
    {
      heading: "Professional Summary",
      text: found("I run warehouses.\nThey run well."),
    },
    { heading: "Certifications", text: found("Forklift licence, 2018") },
    { heading: "References", text: missing },
  ]);
  expect(findings).toEqual([]);
});

test.describe("a resume that isn't in English", () => {
  const FONT = "node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf";

  for (const [language, lines] of [
    [
      "French",
      ["Expérience professionnelle", "Responsable d'entrepôt, Marchandises Exemple, mars 2019 à juin 2023", "Gestion de la réception et des livraisons pour les clients de la région", "Formation", "Diplôme de logistique dans une école du nord", "Compétences", "Planification, conduite de chariots"],
    ],
    [
      "Spanish",
      ["Experiencia laboral", "Jefe de almacén, Tiendas Ejemplo, marzo de 2019 - junio de 2023", "Gestión del equipo de noche y de las entregas para los clientes", "Educación", "Diploma en logística por la escuela de comercio"],
    ],
    [
      "German",
      ["Berufserfahrung", "Lagerleiter, Beispiel Waren, März 2019 bis Juni 2023", "Leitung der Nachtschicht und Planung von Lieferungen für die Kunden mit dem Team", "Ausbildung", "Kaufmann für Spedition an der Beispielschule"],
    ],
    [
      "Russian",
      ["Опыт работы", "Начальник склада, март 2019 - июнь 2023", "Руководил ночной сменой и планировал поставки", "Образование", "Колледж логистики"],
    ],
  ] as const) {
    test(`in ${language} keeps its Extracted Text and has no misleading Findings`, async () => {
      const analysis = await analysisOfDrawing((doc) => {
        doc.font(FONT).text("Jo Sample").text("(555) 010-0199 | jo@example.com");
        for (const line of lines) doc.text(line);
      });

      expect(analysis.seemsEnglish).toBe(false);
      expect(analysis.extractedText).toContain(lines[0]);
      expect(analysis.parsedProfile.contact.email).toEqual(found("jo@example.com"));
      expect(analysis.findings).toEqual([]);
    });
  }

  test("still has Findings that don't depend on the language", async () => {
    const analysis = await analysisWith({
      contact: [],
      body: ["Experiencia", "Gestión del equipo de noche y de las entregas para los clientes", "Educación"],
    });

    expect(types(analysis)).toEqual(["no-email", "no-phone"]);
  });

  test("isn't confused with an English one full of names and terms", async () => {
    for (const body of [
      [],
      ["Skills", "Python, PostgreSQL, Kubernetes, Terraform, Kafka"],
      ["Skills", "AV setup, Pro Tools mixing, Final Cut Pro, Logic Pro, AV systems, MIT, AZ"],
      ["Experience", "Chef de Partie, La Maison de la Mer, Los Angeles, 2019 - 2021", "Le Petit Café du Port, Des Moines, 2016 - 2019", "Trained the team and ran a kitchen for 40 guests"],
    ]) {
      expect((await withBody(...body)).seemsEnglish).toBe(true);
    }
  });
});

test("long runs of awkward text don't make an analysis slow", async () => {
  const started = performance.now();
  await analysisOfDrawing((doc) => {
    for (const heading of ["Experience", "Education", "Skills", "Projects"]) {
      doc.text(heading);
      for (const text of ["2019 - ", "2019 ", "Lead, ", "BA, ", "a: ", "( ", "- ", "Jan ", "e ", "1/", " | "]) {
        doc.text(text.repeat(8000), { lineBreak: false }).moveDown();
      }
      for (let line = 0; line < 40; line++) doc.text("Lead, Goods, 2019 - 2021");
    }
  });

  expect(performance.now() - started).toBeLessThan(5000);
});
