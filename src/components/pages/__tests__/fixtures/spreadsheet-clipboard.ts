/**
 * What spreadsheets put on the clipboard as HTML, captured from the programs.
 */

/**
 * Microsoft Excel 16 (365, Windows 11), A1:C7, with a merged caption and
 * footnote. Capture of 2026-10-30 from jgassens/ChemDraft
 * (packages/fixtures/clipboard-tables/windows-real-excel.html), Apache-2.0.
 */
export const EXCEL_HTML = `
<html xmlns:v="urn:schemas-microsoft-com:vml"
xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:x="urn:schemas-microsoft-com:office:excel"
xmlns="http://www.w3.org/TR/REC-html40">

<head>
<meta http-equiv=Content-Type content="text/html; charset=utf-8">
<meta name=ProgId content=Excel.Sheet>
<meta name=Generator content="Microsoft Excel 15">
<link id=Main-File rel=Main-File
href="file:///C:/Users/user_/AppData/Local/Temp/msohtmlclip1/01/clip.htm">
<link rel=File-List
href="file:///C:/Users/user_/AppData/Local/Temp/msohtmlclip1/01/clip_filelist.xml">
<style>
<!--table
	{mso-displayed-decimal-separator:"\\.";
	mso-displayed-thousand-separator:"\\,";}
@page
	{margin:.75in .7in .75in .7in;
	mso-header-margin:.3in;
	mso-footer-margin:.3in;}
tr
	{mso-height-source:auto;}
col
	{mso-width-source:auto;}
br
	{mso-data-placement:same-cell;}
td
	{padding-top:1px;
	padding-right:1px;
	padding-left:1px;
	mso-ignore:padding;
	color:black;
	font-size:11.0pt;
	font-weight:400;
	font-style:normal;
	text-decoration:none;
	font-family:"Aptos Narrow", sans-serif;
	mso-font-charset:0;
	mso-number-format:General;
	text-align:general;
	vertical-align:bottom;
	border:none;
	mso-background-source:auto;
	mso-pattern:auto;
	mso-protection:locked visible;
	white-space:nowrap;
	mso-rotate:0;}
.xl65
	{text-align:center;}
.xl66
	{mso-number-format:Standard;}
-->
</style>
</head>

<body link="#467886" vlink="#96607D">

<table border=0 cellpadding=0 cellspacing=0 width=159 style='border-collapse:
 collapse;width:119pt'>
<!--StartFragment-->
 <col width=68 span=2 style='width:51pt'>
 <col width=23 style='mso-width-source:userset;mso-width-alt:768;width:17pt'>
 <tr height=19 style='height:14.25pt'>
  <td colspan=3 height=19 class=xl65 width=159 style='height:14.25pt;
  width:119pt'>Table 1. Solvent properties</td>
 </tr>
 <tr height=19 style='height:14.25pt'>
  <td height=19 style='height:14.25pt'>Solvent</td>
  <td>bp (°C)</td>
  <td>Density (g/mL)</td>
 </tr>
 <tr height=19 style='height:14.25pt'>
  <td height=19 style='height:14.25pt'>CH2Cl2</td>
  <td align=right>39.6</td>
  <td class=xl66 align=center>##</td>
 </tr>
 <tr height=19 style='height:14.25pt'>
  <td height=19 style='height:14.25pt'>Ethanol</td>
  <td align=right>78.37</td>
  <td class=xl66 align=center>##</td>
 </tr>
 <tr height=19 style='height:14.25pt'>
  <td height=19 style='height:14.25pt'>Mercury</td>
  <td align=right>356.7</td>
  <td class=xl66 align=center>##</td>
 </tr>
 <tr height=19 style='height:14.25pt'>
  <td height=19 style='height:14.25pt'>Water</td>
  <td align=right>100</td>
  <td class=xl66 align=center>##</td>
 </tr>
 <tr height=19 style='height:14.25pt'>
  <td colspan=3 height=19 class=xl65 style='height:14.25pt'>a Densities at 20
  °C.</td>
 </tr>
<!--EndFragment-->
</table>

</body>

</html>
`;

/**
 * Google Sheets, three rows of a checklist (checkboxes and dates). Cut from
 * the capture in wolf-table/table (test/index.html.test.ts), MIT,
 * copyright the wolf-table authors.
 */
export const SHEETS_HTML = `<google-sheets-html-origin style="color: rgb(0, 0, 0); font-size: medium; font-style: normal; font-variant-ligatures: normal; font-variant-caps: normal; font-weight: 400; letter-spacing: normal; orphans: 2; text-align: start; text-indent: 0px; text-transform: none; white-space: normal; widows: 2; word-spacing: 0px; -webkit-text-stroke-width: 0px; text-decoration-thickness: initial; text-decoration-style: initial; text-decoration-color: initial;">
<table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" style="table-layout: fixed; font-size: 10pt; font-family: arial, sans, sans-serif; width: 0px;">
  <colgroup>
    <col width="46">
      <col width="61">
        <col width="305"></colgroup>
  <tbody>
    <tr style="height: 35px;">
      <td data-sheets-value="{&quot;1&quot;:4,&quot;4&quot;:1}" style="border-bottom: 1px dotted rgb(217, 217, 217); overflow: hidden; padding: 2px 3px; vertical-align: middle; background-color: rgb(243, 243, 243);">TRUE</td>
      <td data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:36716}" data-sheets-numberformat="{&quot;1&quot;:5,&quot;2&quot;:&quot;m\\&quot;/\\&quot;d&quot;}" style="border-bottom: 1px dotted rgb(217, 217, 217); overflow: hidden; padding: 2px 3px; vertical-align: middle; background-color: rgb(243, 243, 243); font-family: Roboto; font-weight: normal; text-decoration: line-through; color: rgb(102, 102, 102); text-align: center;">7/9</td>
      <td data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;Type anything into column A to complete an item&quot;}" style="border-bottom: 1px dotted rgb(217, 217, 217); overflow: hidden; padding: 2px 3px; vertical-align: middle; background-color: rgb(243, 243, 243); font-family: Roboto; font-weight: normal; text-decoration: line-through; color: rgb(102, 102, 102);">Type anything into column A to complete an item</td>
    </tr>
<tr style="height: 35px;">
      <td data-sheets-value="{&quot;1&quot;:4,&quot;4&quot;:0}" style="border-bottom: 1px dotted rgb(217, 217, 217); overflow: hidden; padding: 2px 3px; vertical-align: middle;">FALSE</td>
      <td data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:36747}" data-sheets-numberformat="{&quot;1&quot;:5,&quot;2&quot;:&quot;m\\&quot;/\\&quot;d&quot;}" style="border-bottom: 1px dotted rgb(217, 217, 217); overflow: hidden; padding: 2px 3px; vertical-align: middle; font-family: Roboto; font-weight: normal; color: rgb(67, 67, 67); text-align: center;">8/9</td>
      <td data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;Change the styling of completed items under 'Format' > 'Conditional Formatting' (on the web)&quot;}" style="border-bottom: 1px dotted rgb(217, 217, 217); overflow: hidden; padding: 2px 3px; vertical-align: middle; font-family: Roboto; font-weight: normal; color: rgb(67, 67, 67);">Change the styling of completed items under 'Format' &gt; 'Conditional Formatting' (on the web)</td>
    </tr>
<tr style="height: 35px;">
      <td data-sheets-value="{&quot;1&quot;:4,&quot;4&quot;:0}" style="border-bottom: 1px dotted rgb(217, 217, 217); overflow: hidden; padding: 2px 3px; vertical-align: middle;">FALSE</td>
      <td data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:36778}" data-sheets-numberformat="{&quot;1&quot;:5,&quot;2&quot;:&quot;m\\&quot;/\\&quot;d&quot;}" style="border-bottom: 1px dotted rgb(217, 217, 217); overflow: hidden; padding: 2px 3px; vertical-align: middle; font-family: Roboto; font-weight: normal; color: rgb(67, 67, 67); text-align: center;">9/9</td>
      <td data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;Sort items using the drop-down arrows next to the heading name (on the web)&quot;}" style="border-bottom: 1px dotted rgb(217, 217, 217); overflow: hidden; padding: 2px 3px; vertical-align: middle; font-family: Roboto; font-weight: normal; color: rgb(67, 67, 67);">Sort items using the drop-down arrows next to the heading name (on the web)</td>
    </tr>
</tbody>
</table>
</google-sheets-html-origin>`;
