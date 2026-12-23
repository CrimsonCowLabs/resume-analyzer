// Names that show that the words before them are a town or city. A place that
// isn't here is left out of the Parsed Profile, or is uncertain if it has a
// label. "Chad" and "Jordan" are missing because they are more often people.

const names = `
Alabama, Alaska, Arizona, Arkansas, California, Colorado, Connecticut, Delaware,
District of Columbia, Florida, Georgia, Hawaii, Idaho, Illinois, Indiana, Iowa,
Kansas, Kentucky, Louisiana, Maine, Maryland, Massachusetts, Michigan, Minnesota,
Mississippi, Missouri, Montana, Nebraska, Nevada, New Hampshire, New Jersey,
New Mexico, New York, North Carolina, North Dakota, Ohio, Oklahoma, Oregon,
Pennsylvania, Puerto Rico, Rhode Island, South Carolina, South Dakota, Tennessee,
Texas, Utah, Vermont, Virginia, Washington, West Virginia, Wisconsin, Wyoming,

Alberta, British Columbia, Manitoba, New Brunswick, Newfoundland and Labrador,
Nova Scotia, Ontario, Prince Edward Island, Quebec, Québec, Saskatchewan,
New South Wales, Queensland, South Australia, Tasmania, Victoria,
Western Australia, England, Scotland, Wales, Northern Ireland,

Afghanistan, Albania, Algeria, Angola, Argentina, Armenia, Australia, Austria,
Azerbaijan, Bahamas, Bahrain, Bangladesh, Barbados, Belarus, Belgium, Belize,
Benin, Bolivia, Bosnia and Herzegovina, Botswana, Brazil, Bulgaria, Burkina Faso,
Cambodia, Cameroon, Canada, Chile, China, Colombia, Costa Rica, Croatia, Cuba,
Cyprus, Czechia, Czech Republic, Denmark, Dominican Republic, Ecuador, Egypt,
El Salvador, Estonia, Ethiopia, Fiji, Finland, France, Germany, Ghana, Greece,
Guatemala, Guyana, Haiti, Honduras, Hong Kong, Hungary, Iceland, India,
Indonesia, Iran, Iraq, Ireland, Israel, Italy, Ivory Coast, Jamaica, Japan,
Kazakhstan, Kenya, Kosovo, Kuwait, Laos, Latvia, Lebanon, Libya, Lithuania,
Luxembourg, Malaysia, Malta, Mauritius, Mexico, Moldova, Mongolia, Montenegro,
Morocco, Mozambique, Myanmar, Namibia, Nepal, Netherlands, The Netherlands,
New Zealand, Nicaragua, Nigeria, North Macedonia, Norway, Oman, Pakistan,
Palestine, Panama, Paraguay, Peru, Philippines, Poland, Portugal, Qatar, Romania,
Russia, Rwanda, Saudi Arabia, Senegal, Serbia, Singapore, Slovakia, Slovenia,
Somalia, South Africa, South Korea, Spain, Sri Lanka, Sudan, Sweden, Switzerland,
Syria, Taiwan, Tanzania, Thailand, Trinidad and Tobago, Tunisia, Turkey, Türkiye,
Uganda, Ukraine, United Arab Emirates, United Kingdom, United States,
United States of America, Uruguay, Uzbekistan, Venezuela, Vietnam, Yemen, Zambia,
Zimbabwe`;

const codes = `
AL AK AZ AR CA CO CT DE DC D.C. FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT
NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY
AB BC MB NB NL NS ON PE QC SK YT NT NU NSW VIC QLD TAS ACT UK U.K. US USA U.S.
U.S.A. UAE`;

const REGION_NAMES = new Set(
  names.split(",").map((name) => name.trim().toLowerCase()),
);
const REGION_CODES = new Set(codes.trim().split(/\s+/));

/** Whether this is a country, or a state or province of a few large ones. */
export const isRegion = (text: string) =>
  REGION_CODES.has(text) || REGION_NAMES.has(text.toLowerCase());
