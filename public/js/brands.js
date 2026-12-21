/* Beadify · 多品牌色卡注册表 + 跨品牌色号对照引擎
   品牌与数据来源：
   - MARD 221：公开色卡工具站口径（与 pindou.online 等一致），国内主流默认参考
   - 黄豆豆(Dodo) / 小舞：色号体系与 MARD 221 通用（共用 221 实色编号；实物批次可能存在轻微色差）
   - 漫漫 278：HansBug/pindou-color-data · manman-278（公开色卡数据）
   - 优肯/Artkal 408：官方 C197 + M221 合并色卡（artkal-c197-m221-418-official，剔除透明色）
   - COCO 291：HansBug/pindou-color-data · coco-291（公开色卡数据）
   注意：HEX 为屏幕参考值，不等于实物颜色；严谨对色请以实物色卡为准。
   严格色号对照（XREF）：以 MARD-291 色号为规范 uid，三组来源——
   - 黄豆豆/小舞：色号体系与 MARD 完全通用（uid=自身色号，compat 品牌）
   - 优肯 M 系：官方合并色卡固定前缀规则（MA1↔A1 … MM15↔M15，H1 透明未收录）
   - 漫漫/COCO：abearxiong/get-colors-from-beans 单源数据集——同一 hex 即同一颗
     源色样，经 Mard-291 桥接得色号对应（歧义 hex 与无对应色不入表，回落近似对照）
   表格由 tools/gen-xref.js 派生，可离线复算校验。 */
'use strict';
import * as CM from './colormath.js';

const hexToRgb=CM.hexToRgb,rgbToLab=CM.rgbToLab,deltaE2000=CM.deltaE2000;

  // ---- raw data: group -> [[code,hex],...] ----
  const MARD_LABEL={"A":"黄橙","B":"绿","C":"蓝","D":"紫","E":"粉","F":"红","G":"肤棕","H":"黑白灰","M":"莫兰迪"};
  const MARD_GROUPS={"A":[["A1","#FAF4C8"],["A2","#FFFFD5"],["A3","#FEFF8B"],["A4","#FBED56"],["A5","#F4D738"],["A6","#FEAC4C"],["A7","#FE8B4C"],["A8","#FFDA45"],["A9","#FF995B"],["A10","#F77C31"],["A11","#FFDD99"],["A12","#FE9F72"],["A13","#FFC365"],["A14","#FD543D"],["A15","#FFF365"],["A16","#FFFF9F"],["A17","#FFE36E"],["A18","#FEBE7D"],["A19","#FD7C72"],["A20","#FFD568"],["A21","#FFE395"],["A22","#F4F57D"],["A23","#E6C9B7"],["A24","#F7F8A2"],["A25","#FFD67D"],["A26","#FFC830"]],
    "B":[["B1","#E6EE31"],["B2","#63F347"],["B3","#9EF780"],["B4","#5DE035"],["B5","#35E352"],["B6","#65E2A6"],["B7","#3DAF80"],["B8","#1C9C4F"],["B9","#27523A"],["B10","#95D3C2"],["B11","#5D722A"],["B12","#166F41"],["B13","#CAEB7B"],["B14","#ADE946"],["B15","#2E5132"],["B16","#C5ED9C"],["B17","#9BB13A"],["B18","#E6EE49"],["B19","#24B88C"],["B20","#C2F0CC"],["B21","#156A6B"],["B22","#0B3C43"],["B23","#303A21"],["B24","#EEFCA5"],["B25","#4E846D"],["B26","#8D7A35"],["B27","#CCE1AF"],["B28","#9EE5B9"],["B29","#C5E254"],["B30","#E2FCB1"],["B31","#B0E792"],["B32","#9CAB5A"]],
    "C":[["C1","#E8FFE7"],["C2","#A9F9FC"],["C3","#A0E2FB"],["C4","#41CCFF"],["C5","#01ACEB"],["C6","#50AAF0"],["C7","#3677D2"],["C8","#0F54C0"],["C9","#324BCA"],["C10","#3EBCE2"],["C11","#28DDDE"],["C12","#1C334D"],["C13","#CDE8FF"],["C14","#D5FDFF"],["C15","#22C4C6"],["C16","#1557A8"],["C17","#04D1F6"],["C18","#1D3344"],["C19","#1887A2"],["C20","#176DAF"],["C21","#BEDDFF"],["C22","#67B4BE"],["C23","#C8E2FF"],["C24","#7CC4FF"],["C25","#A9E5E5"],["C26","#3CAED8"],["C27","#D3DFFA"],["C28","#BBCFED"],["C29","#34488E"]],
    "D":[["D1","#AEB4F2"],["D2","#858EDD"],["D3","#2F54AF"],["D4","#182A84"],["D5","#B843C5"],["D6","#AC7BDE"],["D7","#8854B3"],["D8","#E2D3FF"],["D9","#D5B9F8"],["D10","#361851"],["D11","#B9BAE1"],["D12","#DE9AD4"],["D13","#B90095"],["D14","#8B279B"],["D15","#2F1F90"],["D16","#E3E1EE"],["D17","#C4D4F6"],["D18","#A45EC7"],["D19","#D8C3D7"],["D20","#9C32B2"],["D21","#9A009B"],["D22","#333A95"],["D23","#EBDAFC"],["D24","#7786E5"],["D25","#494FC7"],["D26","#DFC2F8"]],
    "E":[["E1","#FDD3CC"],["E2","#FEC0DF"],["E3","#FFB7E7"],["E4","#E8649E"],["E5","#F551A2"],["E6","#F13D74"],["E7","#C63478"],["E8","#FFDBE9"],["E9","#E970CC"],["E10","#D33793"],["E11","#FCDDD2"],["E12","#F78FC3"],["E13","#B5006D"],["E14","#FFD1BA"],["E15","#F8C7C9"],["E16","#FFF3EB"],["E17","#FFE2EA"],["E18","#FFC7DB"],["E19","#FEBAD5"],["E20","#D8C7D1"],["E21","#BD9DA1"],["E22","#B785A1"],["E23","#937A8D"],["E24","#E1BCE8"]],
    "F":[["F1","#FD957B"],["F2","#FC3D46"],["F3","#F74941"],["F4","#FC283C"],["F5","#E7002F"],["F6","#943630"],["F7","#971937"],["F8","#BC0028"],["F9","#E2677A"],["F10","#8A4526"],["F11","#5A2121"],["F12","#FD4E6A"],["F13","#F35744"],["F14","#FFA9AD"],["F15","#D30022"],["F16","#FEC2A6"],["F17","#E69C79"],["F18","#D37C46"],["F19","#C1444A"],["F20","#CD9391"],["F21","#F7B4C6"],["F22","#FDC0D0"],["F23","#F67E66"],["F24","#E698AA"],["F25","#E54B4F"]],
    "G":[["G1","#FFE2CE"],["G2","#FFC4AA"],["G3","#F4C3A5"],["G4","#E1B383"],["G5","#EDB045"],["G6","#E99C17"],["G7","#9D5B3E"],["G8","#753832"],["G9","#E6B483"],["G10","#D98C39"],["G11","#E0C593"],["G12","#FFC890"],["G13","#B7714A"],["G14","#8D614C"],["G15","#FCF9E0"],["G16","#F2D9BA"],["G17","#78524B"],["G18","#FFE4CC"],["G19","#E07935"],["G20","#A94023"],["G21","#B88558"]],
    "H":[["H1","#FDFBFF"],["H2","#FEFFFF"],["H3","#B6B1BA"],["H4","#89858C"],["H5","#48464E"],["H6","#2F2B2F"],["H7","#000000"],["H8","#E7D6DB"],["H9","#EDEDED"],["H10","#EEE9EA"],["H11","#CECDD5"],["H12","#FFF5ED"],["H13","#F5ECD2"],["H14","#CFD7D3"],["H15","#98A6A8"],["H16","#1D1414"],["H17","#F1EDED"],["H18","#FFFDF0"],["H19","#F6EFE2"],["H20","#949FA3"],["H21","#FFFBE1"],["H22","#CACAD4"],["H23","#9A9D94"]],
    "M":[["M1","#BCC6B8"],["M2","#8AA386"],["M3","#697D80"],["M4","#E3D2BC"],["M5","#D0CCAA"],["M6","#B0A782"],["M7","#B4A497"],["M8","#B38281"],["M9","#A58767"],["M10","#C5B2BC"],["M11","#9F7594"],["M12","#644749"],["M13","#D19066"],["M14","#C77362"],["M15","#757D78"]]};
  // NOTE: manman S8 and S9 both carry #D093BC, and "IC04" is zero-padded
  // while its siblings are not. Both look like transcription slips but were
  // verified to match the upstream source verbatim (HansBug/pindou-color-data
  // · manman-278/colors.json, checked 2026-10) — do NOT "fix" them here or
  // this palette diverges from the reference data every other tool uses.
  const MANMAN_GROUPS={"A":[["A1","#FF9280"],["A2","#F73D48"],["A3","#EF4D3E"],["A4","#F92B40"],["A5","#F36328"],["A6","#911932"],["A7","#FCC1DD"],["A10","#F1559F"],["A20","#F893BF"],["A11","#EC4072"],["A12","#C63674"],["A13","#FDDBE9"],["A14","#E575C7"],["A15","#E0677A"],["A16","#D33997"],["A17","#BB0126"],["A18","#FDA276"],["A19","#F7DAD4"],["A21","#B5026A"],["A22","#F8516D"],["A23","#F5C9CA"],["A24","#F45C45"],["A25","#FCADB2"],["A8","#F6BDE8"],["A9","#E9639E"]],
    "B":[["B1","#FCFED6"],["B2","#FCFF92"],["B3","#F7EC5C"],["B4","#F0D83A"],["B5","#FDA951"],["B6","#FA8C4F"],["B7","#E7B34E"],["B8","#F3A014"],["B9","#DA8C42"],["B10","#FDD94D"],["B11","#F99C5F"],["B12","#F47E36"],["B13","#FEC667"],["B14","#F85842"],["B15","#FBF65E"]],
    "C":[["C1","#DFF139"],["C2","#64F343"],["C3","#5FDF34"],["C4","#39E158"],["C5","#1D9E54"],["C6","#2A5037"],["C7","#9FF685"],["C8","#FFFEE4"],["C9","#64E0A4"],["C10","#3FAE7C"],["C11","#9AD1BA"],["C12","#627032"],["C13","#1A6E3D"],["C14","#C8E87D"],["C15","#ACE84C"],["C16","#305335"],["C17","#C0ED9C"],["C18","#9EB33E"],["C19","#E6ED4F"]],
    "D":[["D1","#ABF8FE"],["D2","#9EE0F8"],["D3","#44CDFB"],["D4","#54A7E9"],["D5","#ACB7EF"],["D6","#868DD3"],["D7","#06ABE3"],["D8","#3977CC"],["D9","#0F52BD"],["D10","#3653AF"],["D11","#162C7E"],["D12","#8758A9"],["D13","#B34EC6"],["D14","#B37BDC"],["D15","#301A49"],["D16","#E3D2FE"],["D17","#D6BAF5"],["D18","#2F1E8E"],["D19","#BCBAE2"],["D20","#DC99CE"],["D21","#B5038F"],["D22","#882893"],["D23","#E2E4F0"],["D24","#C7D3F9"],["D25","#3DBBE3"],["D26","#CDE7FE"],["D27","#9A64B8"],["D28","#1E334E"],["D29","#21C5C4"],["D30","#D6FDFC"],["D31","#1858A2"],["D32","#02D1F3"],["D33","#D8C2D9"],["D34","#9C34AD"],["D35","#940595"],["D36","#213244"]],
    "DH":[["DH1","#383995"],["DH10","#CAEDCF"],["DH11","#1B1213"],["DH12","#343B1A"],["DH13","#A5452F"],["DH14","#BEDDFC"],["DH15","#26B78E"],["DH2","#176268"],["DH3","#DD7D41"],["DH4","#98A6A6"],["DH5","#FFE4D6"],["DH6","#188690"],["DH7","#0A4241"],["DH8","#D50527"],["DH9","#1A70A9"]],
    "E":[["E1","#F6D4CB"],["E2","#FAF5CD"],["E3","#FFE4D3"],["E4","#FCC6AC"],["E5","#F1C4A5"],["E6","#DCB387"],["E7","#98503A"],["E8","#713D2F"],["E9","#913635"],["E10","#E4B685"],["E11","#FEDB99"],["E12","#DAC898"],["E13","#FEC993"],["E14","#8B684C"],["E15","#874628"],["E16","#592323"],["E17","#B2714B"],["E18","#FDF6EE"],["E19","#F6F8E3"],["E20","#F2D8C1"],["E21","#FAD4BF"],["E22","#79544E"],["E23","#F4EFD1"]],
    "F":[["F1","#FBFBFB"],["F2","#FFFFFF"],["F3","#B4B4B4"],["F4","#878787"],["F5","#464648"],["F6","#2C2C2C"],["F7","#010101"],["F8","#E7D6DC"],["F9","#ECEAEB"],["F10","#EFEDEE"],["F11","#CDCDCD"],["F12","#CED7D4"]],
    "G":[["G2","#CACADA"],["G3","#F3F6A9"],["G4","#FFD785"],["G5","#FEC832"],["G6","#E3FBB1"],["G7","#B2E694"],["G8","#DEBEE5"],["G9","#E09DAF"],["G10","#E84854"],["G11","#9B9C94"],["G12","#92AD60"],["G1","#F8FBE6"],["G13","#BDCEED"],["G14","#BDCEE8"],["G15","#364A89"]],
    "IC":[["IC1","#FCFFF8"],["IC2","#FBF4EC"],["IC3","#6BB1BB"],["IC04","#FEFF97"],["IC5","#E8FAA6"],["IC6","#F0EEEF"],["IC7","#F7E3EC"],["IC8","#FADBF8"],["IC9","#FDE173"],["IC10","#F8C0A9"],["IC11","#F2EEE5"],["IC12","#F6BBD1"],["IC13","#FBCBDB"],["IC14","#FCBF80"],["IC15","#FD7E77"]],
    "N":[["N5","#3349C3"],["N1","#F13484"],["N2","#FB852B"],["N3","#F8ED33"],["N4","#32C958"]],
    "Q":[["Q2","#C09DA4"],["Q3","#937D8A"],["Q4","#B58B9F"],["Q5","#BE454A"],["Q6","#F9D66E"],["Q7","#907C35"],["Q8","#B38561"],["Q9","#E89B7D"],["Q10","#D07E4A"],["Q11","#C8E2F9"],["Q12","#96A09F"],["Q13","#4E846D"],["Q1","#D7C6CE"],["Q14","#768AE1"],["Q15","#4950C2"]],
    "R":[["R01","#D6C6EB"],["R02","#F7C3D0"],["R03","#F2BBC6"],["R04","#C69495"],["R05","#EC806D"],["R06","#EDF878"],["R07","#FAE393"],["R08","#E1C9BD"],["R09","#C6DF5F"],["R10","#D0E0AF"],["R11","#9EE5BB"],["R12","#42ADD1"],["R13","#7EC5F9"],["R14","#A9E8E0"],["R15","#D0DEEF"]],
    "YX":[["YX1","#B0AA86"],["YX10","#A88764"],["YX11","#BBC6B6"],["YX12","#909994"],["YX13","#B0A796"],["YX14","#AE8082"],["YX15","#E0D4BC"],["YX2","#697E80"],["YX3","#C37463"],["YX4","#9D7693"],["YX5","#644B51"],["YX6","#D0CBAE"],["YX7","#747D7A"],["YX8","#C79266"],["YX9","#C6B2BB"]],
    "Y":[["Y1","#FF6FB7"],["Y2","#FDB583"],["Y3","#D8FCA4"],["Y4","#91DAFB"],["Y5","#E987EA"]],
    "L":[["L2","#F8DA54"],["L6","#FCFDFF"],["L7","#56534E"]],
    "P":[["P1","#F9F9F9"],["P2","#ABABAB"],["P3","#EB903F"],["P4","#B6DBAF"],["P5","#FEA2A3"],["P6","#E79273"],["P7","#ECDB59"],["P8","#63CEA2"],["P9","#F1E9D4"],["P10","#FFDEE9"],["P11","#FEBDA7"],["P12","#E9EDEE"],["P13","#DBD9DA"],["P14","#FDC24E"],["P15","#FCBFD1"],["P16","#DFAAA4"],["P17","#ADCBF1"],["P18","#DBC7EA"],["P19","#FDA42E"],["P20","#E8BEC2"],["P21","#A3656A"],["P22","#337BAD"],["P23","#668575"]],
    "T":[["T1","#D40E1F"],["T2","#945AB1"],["T3","#1960C8"],["T4","#1EBA93"],["T5","#1D779C"],["T6","#FCECF7"],["T7","#D8D4D3"]],
    "S":[["S1","#A3E7DC"],["S2","#78CEE7"],["S3","#3FCDCE"],["S4","#7DCA9C"],["S5","#4E8379"],["S6","#E3CCBA"],["S7","#F3C6C0"],["S8","#D093BC"],["S9","#D093BC"],["S10","#9F85CF"],["S11","#C8E664"],["S12","#F6BB6F"],["S13","#A17140"],["S14","#C76A62"],["S15","#6B372C"]]};
  const YOUKEN_GROUPS={"C":[["C01","#FFFFFF"],["C02","#000000"],["C03","#FF8200"],["C04","#FF7F41"],["C05","#E4002B"],["C06","#BA0C2F"],["C07","#EF95CF"],["C08","#F04E98"],["C09","#E24585"],["C10","#F8E08E"],["C11","#FFC72C"],["C12","#9BE198"],["C13","#93C90E"],["C14","#009A44"],["C15","#007862"],["C16","#FF6A39"],["C17","#FF5C39"],["C18","#8DC8E8"],["C19","#56B7E6"],["C20","#0090DA"],["C21","#004EA8"],["C22","#F7CED7"],["C23","#EAA794"],["C24","#EFD19F"],["C25","#A388D8"],["C26","#9569BE"],["C27","#483698"],["C28","#C67D30"],["C29","#A4493D"],["C30","#93262C"],["C31","#A37F74"],["C32","#683431"],["C33","#A7A8AA"],["C34","#888B8D"],["C35","#A09F9D"],["C36","#E68699"],["C37","#0067B9"],["C38","#418FDE"],["C39","#A4DBE8"],["C40","#E1D555"],["C41","#FBDB65"],["C42","#FFC845"],["C43","#A50034"],["C44","#FF808B"],["C45","#4A7C68"],["C46","#F0EC74"],["C47","#ECC3B2"],["C48","#FFB549"],["C49","#EC86D0"],["C50","#C5B4E3"],["C51","#F5E1A4"],["C52","#5949A7"],["C53","#C4D600"],["C54","#00B2A9"],["C55","#6CC24A"],["C56","#97999B"],["C57","#D50032"],["C58","#2C2D65"],["C59","#861F41"],["C60","#BBDDE6"],["C61","#F1E6B2"],["C62","#FF585D"],["C63","#F1A7DC"],["C64","#CE0058"],["C65","#E3775E"],["C66","#F67599"],["C67","#B14EB5"],["C68","#62B5E5"],["C69","#333F48"],["C70","#183028"],["C71","#FFA300"],["C72","#FFB25B"],["C73","#B86125"],["C74","#D5A286"],["C75","#AA8066"],["C76","#FF6D6A"],["C77","#B04A5A"],["C78","#862633"],["C79","#99D6EA"],["C80","#00968F"],["C81","#48A9C5"],["C82","#009CBD"],["C83","#0085AD"],["C84","#ABAD23"],["C85","#999B30"],["C86","#008522"],["C87","#D9D9D6"],["C88","#C8C9C7"],["C89","#B1B3B3"],["C90","#53565A"],["C91","#D69A2D"],["C92","#F1C6A7"],["C93","#DCA59C"],["C94","#F18070"],["C95","#FA9370"],["C96","#EA7600"],["C97","#6CACE4"],["C98","#71C5E8"],["C99","#63B1BC"],["C100","#00A3E1"],["C101","#0076CF"],["C102","#0057B8"],["C103","#007D9B"],["C104","#007D8A"],["C105","#006A8E"],["C106","#007096"],["C107","#D5CB9F"],["C108","#CFC493"],["C109","#C0B561"],["C110","#998542"],["C111","#897630"],["C112","#CAC7A7"],["C113","#BFBB98"],["C114","#B0AA7E"],["C115","#899064"],["C116","#7A7256"],["C117","#5B792F"],["C118","#9CDBD9"],["C119","#7AE1BF"],["C120","#77C19A"],["C121","#00B467"],["C122","#37C400"],["C123","#257226"],["C124","#008675"],["C125","#007367"],["C126","#DFC8E7"],["C127","#D48BC8"],["C128","#EABEDB"],["C129","#DD74A1"],["C130","#C1A0DA"],["C131","#FB637E"],["C132","#C800A1"],["C133","#87189D"],["C134","#AAB7E8"],["C135","#B9B7E7"],["C136","#7BA2E1"],["C137","#5F8DDA"],["C138","#5576D1"],["C139","#485CC7"],["C140","#476ACD"],["C141","#365ABD"],["C142","#3448AA"],["C143","#002D72"],["C144","#E9E186"],["C145","#A6192E"],["C146","#86C8BC"],["C147","#866761"],["C148","#EFDBB2"],["C149","#8B84D7"],["C150","#3E4827"],["C151","#C0AEE4"],["C152","#C2BDE0"],["C153","#F3CFB3"],["C154","#C58B68"],["C155","#63666A"],["C156","#4B4F54"],["C157","#1D252D"]],
    "CE":[["CE01","#D1DDE6"],["CE02","#9BB8D3"],["CE03","#6AD1E3"],["CE04","#03C1AA"],["CE05","#2CD5C4"],["CE06","#147BD1"],["CE07","#BFA5B8"],["CE08","#9B7793"],["CE09","#693C5E"],["CE10","#C964CF"],["CE11","#AD1AAC"],["CE12","#FFC27B"],["CE13","#E6A65D"],["CE14","#D38235"],["CE15","#C16C18"],["CE16","#F5B6CD"],["CE17","#5D2A2C"]],
    "CG":[["CG01","#B2B9BF"],["CG02","#BEA6BA"],["CG03","#62B6D8"],["CG04","#8985C1"],["CG05","#CB9D96"],["CG06","#8ABA96"],["CG07","#94637F"]],
    "CP":[["CP01","#8ECAB2"],["CP02","#CD8F75"],["CP03","#CBA16C"],["CP04","#BC8DA4"],["CP05","#8A506A"],["CP06","#3063A3"],["CP07","#3E5694"]],
    "MA":[["MA1","#FFF6D4"],["MA2","#F6F9E5"],["MA3","#FFFBAA"],["MA4","#FFDF58"],["MA5","#FECF4D"],["MA6","#FFA80C"],["MA7","#FF8837"],["MA8","#EAC431"],["MA9","#F1AA8F"],["MA10","#FF8F42"],["MA11","#FFE1A1"],["MA12","#F4B39C"],["MA13","#FFB100"],["MA14","#FF6510"],["MA15","#DAF05C"],["MA16","#F9FBBE"],["MA17","#FFD976"],["MA18","#FFCA9A"],["MA19","#EC7A92"],["MA20","#E5BE55"],["MA21","#FFE596"],["MA22","#F7E898"],["MA23","#F0CBB1"],["MA24","#F5FCD1"],["MA25","#F6D487"],["MA26","#FFCB4B"]],
    "MB":[["MB1","#D2E318"],["MB2","#79CD41"],["MB3","#82D7A1"],["MB4","#65DF4F"],["MB5","#5FC873"],["MB6","#49D1AE"],["MB7","#009696"],["MB8","#08774F"],["MB9","#183823"],["MB10","#83CFC3"],["MB11","#5A6A27"],["MB12","#045F45"],["MB13","#E2FFB3"],["MB14","#9DD12E"],["MB15","#254B3C"],["MB16","#D0FCAD"],["MB17","#8CA12A"],["MB18","#D2D958"],["MB19","#49BCA9"],["MB20","#E8FDEC"],["MB21","#188B81"],["MB22","#0C5C5B"],["MB23","#3D461B"],["MB24","#EAFCB6"],["MB25","#538771"],["MB26","#8A7A40"],["MB27","#D2DEB6"],["MB28","#9FF4C2"],["MB29","#BBD747"],["MB30","#F5FFE6"],["MB31","#BFE1C2"],["MB32","#9FBA5C"]],
    "MC":[["MC1","#D5E3DE"],["MC2","#BBF1F4"],["MC3","#73C0DF"],["MC4","#33B3E1"],["MC5","#00A3CA"],["MC6","#58A0D9"],["MC7","#0588CC"],["MC8","#005F9E"],["MC9","#086FB9"],["MC10","#52B4E0"],["MC11","#00A9B9"],["MC12","#1C375A"],["MC13","#CEE0F0"],["MC14","#EBF5F4"],["MC15","#00AAAD"],["MC16","#004C7D"],["MC17","#5BD4F6"],["MC18","#36515C"],["MC19","#0F909D"],["MC20","#0084B7"],["MC21","#DDECFA"],["MC22","#84BAC2"],["MC23","#CBDBDB"],["MC24","#88BDE2"],["MC25","#B3ECE0"],["MC26","#3E9EBF"],["MC27","#E9F0F3"],["MC28","#C2CDE3"],["MC29","#586B8F"]],
    "MD":[["MD1","#7292E2"],["MD2","#6E8CCC"],["MD3","#13419A"],["MD4","#1E3175"],["MD5","#B850B2"],["MD6","#AD92E9"],["MD7","#5F2D91"],["MD8","#D7CDF1"],["MD9","#BDB2E6"],["MD10","#251B58"],["MD11","#A2BBE7"],["MD12","#CF8BBE"],["MD13","#B80096"],["MD14","#A137A7"],["MD15","#4A388A"],["MD16","#DCE8F6"],["MD17","#AECEF0"],["MD18","#B38EDB"],["MD19","#E8D2EA"],["MD20","#B460C3"],["MD21","#842A94"],["MD22","#4B5E9E"],["MD23","#D6D2E2"],["MD24","#7776D1"],["MD25","#3837A8"],["MD26","#DDC8DD"]],
    "ME":[["ME1","#FDD6C9"],["ME2","#FFD8F4"],["ME3","#FFA0C3"],["ME4","#F67AAB"],["ME5","#DA5B95"],["ME6","#FF4B78"],["ME7","#9E156B"],["ME8","#FFE1E6"],["ME9","#F378CA"],["ME10","#BE316D"],["ME11","#FFE8DA"],["ME12","#FFA5C6"],["ME13","#B53883"],["ME14","#FFDDC7"],["ME15","#E5C6D0"],["ME16","#F9F2EB"],["ME17","#E7DCE6"],["ME18","#FFD3E6"],["ME19","#FFD5EC"],["ME20","#F3DCE8"],["ME21","#BD9CA3"],["ME22","#C578A5"],["ME23","#A37A9B"],["ME24","#F4E8FF"]],
    "MF":[["MF1","#FF7F67"],["MF2","#FF5D46"],["MF3","#E3564A"],["MF4","#C7270D"],["MF5","#BE0A27"],["MF6","#83411E"],["MF7","#730037"],["MF8","#AB0022"],["MF9","#DE7995"],["MF10","#AB613C"],["MF11","#5C2929"],["MF12","#F34461"],["MF13","#C64239"],["MF14","#FFA5BB"],["MF15","#BC0018"],["MF16","#FFD7CB"],["MF17","#F19D8A"],["MF18","#DC7B45"],["MF19","#C74651"],["MF20","#D8A89E"],["MF21","#EB9DB9"],["MF22","#FFD4D4"],["MF23","#EA8474"],["MF24","#F7C1C5"],["MF25","#FC5768"]],
    "MG":[["MG1","#FFE7C8"],["MG2","#FFD6C3"],["MG3","#EEB694"],["MG4","#D9A58C"],["MG5","#F49630"],["MG6","#F19937"],["MG7","#AC745B"],["MG8","#694A42"],["MG9","#F7CC9D"],["MG10","#C7832F"],["MG11","#D3C391"],["MG12","#E6B986"],["MG13","#C67B4F"],["MG14","#8D6242"],["MG15","#F6F7E2"],["MG16","#F2E7D7"],["MG17","#786562"],["MG18","#FEF5EB"],["MG19","#F0AB47"],["MG20","#AE6949"],["MG21","#BF8C6E"]],
    "MH":[["MH2","#FFFFFF"],["MH3","#9B9B9B"],["MH4","#6D6D6D"],["MH5","#4D4D4D"],["MH6","#3A3A3A"],["MH7","#000000"],["MH8","#FFF0F1"],["MH9","#E3E6DF"],["MH10","#E2E0E7"],["MH11","#BCB8B5"],["MH12","#F7F3E1"],["MH13","#EADDC8"],["MH14","#B8C8C5"],["MH15","#99ABAC"],["MH16","#444236"],["MH17","#FAFBF5"],["MH18","#FEFEEE"],["MH19","#FBF2E4"],["MH20","#9EAEAD"],["MH21","#FDFFF2"],["MH22","#EDEDE7"],["MH23","#B4B8A7"]],
    "MM":[["MM1","#AEBBA8"],["MM2","#729376"],["MM3","#6A8890"],["MM4","#BEB39D"],["MM5","#B8B78C"],["MM6","#B2AC93"],["MM7","#BC9F94"],["MM8","#968381"],["MM9","#B39D88"],["MM10","#B796A3"],["MM11","#B096B9"],["MM12","#685951"],["MM13","#C79582"],["MM14","#CA694F"],["MM15","#929FA9"]]};
  const COCO_GROUPS={"A":[["A01","#FFFFFF"],["A02","#FEFCFF"],["A03","#FFFDF7"],["A04","#FFFCEE"],["A05","#FFFBEE"],["A06","#F1EADC"],["A07","#FCFCF9"],["A08","#EFF0EB"],["A09","#FFF7FF"],["A10","#F4F9FF"],["A11","#FFFDF7"],["A12","#F3F5F1"]],
    "B":[["B01","#D3DDDE"],["B02","#D6E8EB"],["B03","#AFBBBD"],["B04","#A7BDC4"],["B05","#7F8A8A"],["B06","#5D6163"],["B07","#3A3E40"],["B08","#2B2B2B"],["B09","#000000"],["B10","#C3D1CE"],["B11","#DCE0C8"]],
    "C":[["C01","#FF6C71"],["C02","#FF6F60"],["C03","#FF6464"],["C04","#F66B4E"],["C05","#FF8046"],["C06","#F0393B"],["C07","#E03638"],["C08","#CC3133"],["C09","#B82D2D"],["C10","#783644"]],
    "D":[["D1","#FFDD94"],["D2","#FFD3A1"],["D3","#FFD64F"],["D4","#FFC31F"],["D5","#FFBA30"],["D6","#FFAE82"],["D7","#FF985C"],["D8","#F28D51"]],
    "E":[["E01","#FFFFD5"],["E02","#FFF7D2"],["E03","#FFFFB3"],["E04","#FFFA6A"],["E05","#FFFF9B"],["E06","#FFDA7C"],["E07","#FFEB41"],["E08","#FCCF3E"],["E09","#FFC845"],["E10","#FFDF91"],["E11","#FFF3A2"],["E12","#FFDFBA"],["E13","#FFFFD0"],["E14","#FFDD78"],["E15","#FCBA49"]],
    "F":[["F01","#F1FFC2"],["F02","#E3FC9A"],["F03","#D2FCAE"],["F04","#97F5A9"],["F05","#E7F247"],["F06","#C5E848"],["F07","#F7FA46"],["F08","#8ECF53"],["F09","#6FEB67"],["F10","#65C964"],["F11","#3D8C57"],["F12","#1D734E"],["F13","#8FA335"],["F14","#515C22"],["F15","#2A4A2E"],["F16","#27452B"],["F17","#323815"],["F18","#5B8265"],["F19","#948037"],["F20","#E0E8B5"],["F21","#BCF7B1"],["F22","#EDF256"],["F23","#F6FCCB"],["F24","#DEF7AF"],["F25","#B5C26D"]],
    "G":[["G01","#E9FADF"],["G02","#E9FFE3"],["G03","#9EDBC8"],["G04","#66E0B2"],["G05","#189E7F"],["G06","#56BD96"],["G07","#3D8773"],["G08","#28594C"]],
    "GB":[["GB1","#FF4D5E"],["GB2","#FF916E"],["GB3","#F7F587"],["GB4","#CBE38A"],["GB5","#8E92E6"],["GB6","#5193B5"],["GB7","#D42D7B"],["GB8","#7C76BD"]],
    "H":[["H01","#DEFAFC"],["H02","#F0FEF2"],["H03","#BDF6ED"],["H04","#B7EEF7"],["H05","#58CBF0"],["H06","#E3FDFF"],["H07","#00AACC"],["H08","#64B2DB"],["H09","#30CBE4"],["H10","#00C5CF"],["H11","#00BAB7"],["H12","#2397A3"],["H13","#198DB4"],["H14","#0065A1"],["H15","#1F5082"],["H16","#0D55B3"],["H17","#0787AC"],["H18","#335F7D"],["H19","#56D7E3"],["H20","#304561"],["H21","#49608F"],["H22","#323578"],["H23","#2C3B4A"],["H24","#324752"],["H25","#78C4BE"],["H26","#DCF2EA"],["H27","#92D4F0"],["H28","#B2F0D7"],["H29","#55B5C4"],["H30","#DFF1FB"],["H31","#BBE3F0"],["H32","#4D6A86"]],
    "J":[["J01","#F2FAFF"],["J02","#F5F2FF"],["J03","#E7E6FF"],["J04","#E1DCFC"],["J05","#BCE3FB"],["J06","#C3E1F7"],["J07","#A8CCF0"],["J08","#7DA1C8"],["J09","#E5E5FA"],["J10","#D7B1E3"],["J11","#9F92CF"],["J12","#B36BAA"],["J13","#978BBF"],["J14","#B15095"],["J15","#56498F"],["J16","#74458A"],["J17","#9563B0"],["J18","#6F4285"],["J19","#07004A"],["J20","#6C82C9"],["J21","#3C46A1"],["J22","#EAD5FA"]],
    "K":[["K01","#FFF8F3"],["K02","#FFF1E9"],["K03","#FADBD2"],["K04","#FCEBE9"],["K05","#FFE0C4"],["K06","#FFE8D4"],["K07","#FFBCB8"],["K08","#FF9D8A"],["K09","#FFC5A7"],["K10","#FC9798"],["K11","#FFF0F5"],["K12","#FFEBDE"],["K13","#FFE5E6"],["K14","#FFE9F2"],["K15","#FFE7F2"],["K16","#FFC7DD"],["K17","#F7A3C4"],["K18","#F78FCE"],["K19","#F26697"],["K20","#E6758A"],["K21","#E985B1"],["K22","#FF4576"],["K23","#C9427D"],["K24","#AD5081"],["K25","#AB3967"],["K26","#EDE2F0"],["K27","#E0C4C3"],["K28","#D4A0B7"],["K29","#A18A98"],["K30","#FAF2FF"],["K31","#F7B38C"],["K32","#E08743"],["K33","#BF5960"],["K34","#D4A492"],["K35","#FCC7CC"],["K36","#FFD3BF"],["K37","#FA9276"],["K38","#FFCDD0"],["K39","#E34447"]],
    "L":[["L1","#D40E1F"],["L10","#F8DA54"],["L11","#FCECF7"],["L12","#D8D4D3"],["L13","#56534E"],["L14","#FFFFFF"],["L2","#F13484"],["L3","#FB852B"],["L4","#F8ED33"],["L5","#32C958"],["L6","#1EBA93"],["L7","#1D779C"],["L8","#1960C8"],["L9","#945AB1"]],
    "M":[["M01","#F9F9F9"],["M02","#ABABAB"],["M03","#B6DBAF"],["M04","#FEA2A3"],["M05","#EB903F"],["M06","#63CEA2"],["M07","#E79273"],["M08","#ECDB59"],["M09","#DBD9DA"],["M10","#DBC7EA"],["M11","#F1E9D4"],["M12","#E9EDEE"],["M13","#ADCBF1"],["M14","#337BAD"],["M15","#668575"],["M16","#FDC24E"],["M17","#FDA42E"],["M18","#FEBDA7"],["M19","#FFDEE9"],["M20","#FCBFD1"],["M21","#E8BEC2"],["M22","#DFAAA4"],["M23","#A3656A"]],
    "N":[["N1","#FF6FB7"],["N2","#FDB583"],["N3","#D8FCA4"],["N4","#91DAFB"],["N5","#E987EA"]],
    "S":[["S1","#A3E7DC"],["S10","#F6BB6F"],["S11","#F3C6C0"],["S12","#C76A62"],["S13","#D093BC"],["S14","#E58EAE"],["S15","#9F85CF"],["S2","#78CEE7"],["S3","#3FCDCE"],["S4","#4E8379"],["S5","#7DCA9C"],["S6","#C8E664"],["S7","#E3CCBA"],["S8","#A17140"],["S9","#6B372C"]],
    "W":[["W1","#FEFB00"],["W2","#FFEBFA"],["W3","#F2A5E8"],["W4","#E9EC91"],["W5","#76CEDE"]],
    "Y":[["Y01","#D5E8D7"],["Y02","#95B091"],["Y03","#62858A"],["Y04","#E0D6C3"],["Y05","#DED7B1"],["Y06","#BDB293"],["Y07","#C9BCA9"],["Y08","#B8A9A6"],["Y09","#CCB88B"],["Y10","#C2B5BC"],["Y11","#AE99B0"],["Y12","#5C5153"],["Y13","#E0AC82"],["Y14","#DE8D6D"],["Y15","#95A19C"]],
    "Z":[["Z01","#FFF3DE"],["Z02","#FFEAC2"],["Z03","#FDFCD9"],["Z04","#FAE8C8"],["Z05","#FFDDAB"],["Z06","#F5C69B"],["Z07","#F0E49E"],["Z08","#E6C495"],["Z09","#FCDA95"],["Z10","#F0AC46"],["Z11","#F5AE48"],["Z12","#FAB646"],["Z13","#F0D393"],["Z14","#BD8A6A"],["Z15","#BD9044"],["Z16","#54483A"],["Z17","#9E836C"],["Z18","#A67E61"],["Z19","#A36943"],["Z20","#A16446"],["Z21","#9E5B4E"],["Z22","#57423B"],["Z23","#5C3F3B"],["Z24","#C7A58D"]]};

  // ---- strict cross-brand code crosswalk (严格色号对照) ----
  // code -> canonical MARD-291 uid, derived from the single-source dataset
  // (same hex = same source swatch). Ambiguous/duplicate hexes and colors with
  // no counterpart are excluded — they fall back to approximate matching.
  // Regenerate & verify with tools/gen-xref.js.
  const MANMAN_UID={A1:'F1',A10:'E5',A11:'E6',A12:'E7',A13:'E8',A14:'E9',A15:'F9',A16:'E10',A17:'F8',A18:'A12',A19:'E11',A2:'F2',A20:'E12',A21:'E13',A22:'F12',A23:'E15',A24:'F13',A25:'F14',A3:'F3',A4:'F4',A6:'F7',A7:'E2',A8:'E3',A9:'E4',B1:'A2',B11:'A9',B12:'A10',B13:'A13',B14:'A14',B15:'A15',B2:'A3',B3:'A4',B5:'A6',B6:'A7',B7:'G5',B8:'G6',B9:'G10',C1:'B1',C10:'B7',C11:'B10',C12:'B11',C13:'B12',C14:'B13',C15:'B14',C16:'B15',C17:'B16',C18:'B17',C19:'B18',C2:'B2',C3:'B4',C4:'B5',C5:'B8',C6:'B9',C7:'B3',C9:'B6',D1:'C2',D10:'D3',D11:'D4',D12:'D7',D13:'D5',D14:'D6',D15:'D10',D16:'D8',D17:'D9',D18:'D15',D19:'D11',D2:'C3',D20:'D12',D21:'D13',D22:'D14',D23:'D16',D24:'D17',D25:'C10',D26:'C13',D27:'D18',D28:'C12',D29:'C15',D3:'C4',D30:'C14',D31:'C16',D32:'C17',D33:'D19',D34:'D20',D35:'D21',D36:'C18',D4:'C6',D5:'D1',D6:'D2',D7:'C5',D8:'C7',D9:'C8',DH1:'D22',DH10:'B20',DH11:'H16',DH12:'B23',DH13:'G20',DH14:'C21',DH15:'B19',DH2:'B21',DH3:'G19',DH4:'H15',DH5:'G18',DH6:'C19',DH7:'B22',DH8:'F15',DH9:'C20',E1:'E1',E10:'G9',E11:'A11',E12:'G11',E13:'G12',E14:'G14',E15:'F10',E17:'G13',E18:'H12',E2:'A1',E20:'G16',E21:'E14',E22:'G17',E23:'H13',E3:'G1',E4:'G2',E5:'G3',E6:'G4',E7:'G7',E9:'F6',F1:'H1',F10:'H9',F11:'H11',F12:'H14',F2:'H2',F3:'H3',F4:'H4',F5:'H5',F6:'H6',F7:'H7',F8:'H8',F9:'H10',G10:'F25',G11:'H23',G12:'B32',G13:'C28',G15:'C29',G2:'H22',G3:'A24',G4:'A25',G5:'A26',G6:'B30',G7:'B31',G8:'E24',G9:'F24',IC04:'A16',IC1:'H18',IC10:'F16',IC11:'H19',IC12:'E19',IC13:'E18',IC14:'A18',IC15:'A19',IC2:'E16',IC3:'C22',IC5:'B24',IC6:'H17',IC7:'E17',IC8:'D23',IC9:'A17',L2:'R10',L6:'T1',L7:'R13',N1:'R2',N2:'R3',N3:'R4',N4:'R5',N5:'C9',P1:'P1',P10:'P19',P11:'P18',P12:'P12',P13:'P9',P14:'P16',P15:'P20',P16:'P22',P17:'P13',P18:'P10',P19:'P17',P2:'P2',P20:'P21',P21:'P23',P22:'P14',P23:'P15',P3:'P5',P4:'P3',P5:'P4',P6:'P7',P7:'P8',P8:'P6',P9:'P11',Q1:'E20',Q10:'F18',Q11:'C23',Q12:'H20',Q13:'B25',Q14:'D24',Q15:'D25',Q2:'E21',Q3:'E23',Q4:'E22',Q5:'F19',Q6:'A20',Q7:'B26',Q8:'G21',Q9:'F17',R01:'D26',R02:'F22',R03:'F21',R04:'F20',R05:'F23',R06:'A22',R07:'A21',R08:'A23',R09:'B29',R10:'B27',R11:'B28',R12:'C26',R13:'C24',R14:'C25',R15:'C27',S1:'R14',S10:'R28',S11:'R19',S12:'R23',S13:'R21',S14:'R25',S15:'R22',S2:'R15',S3:'R16',S4:'R18',S5:'R17',S6:'R20',S7:'R24',T1:'R1',T2:'R9',T3:'R8',T4:'R6',T5:'R7',T6:'R11',T7:'R12',Y1:'Y1',Y2:'Y2',Y3:'Y3',Y4:'Y4',Y5:'Y5',YX1:'M6',YX10:'M9',YX11:'M1',YX12:'M2',YX13:'M7',YX14:'M8',YX15:'M4',YX2:'M3',YX3:'M14',YX4:'M11',YX5:'M12',YX6:'M5',YX7:'M15',YX8:'M13',YX9:'M10'};
  const COCO_UID={L1:'R1',L10:'R10',L11:'R11',L12:'R12',L13:'R13',L2:'R2',L3:'R3',L4:'R4',L5:'R5',L6:'R6',L7:'R7',L8:'R8',L9:'R9',M01:'P1',M02:'P2',M03:'P3',M04:'P4',M05:'P5',M06:'P6',M07:'P7',M08:'P8',M09:'P9',M10:'P10',M11:'P11',M12:'P12',M13:'P13',M14:'P14',M15:'P15',M16:'P16',M17:'P17',M18:'P18',M19:'P19',M20:'P20',M21:'P21',M22:'P22',M23:'P23',N1:'Y1',N2:'Y2',N3:'Y3',N4:'Y4',N5:'Y5',S1:'R14',S10:'R23',S11:'R24',S12:'R25',S13:'R26',S14:'R27',S15:'R28',S2:'R15',S3:'R16',S4:'R17',S5:'R18',S6:'R19',S7:'R20',S8:'R21',S9:'R22',W2:'Q4',W3:'Q1',W4:'Q2',W5:'Q5'};

  // ---- brand factory ----
  // uidOf: code -> canonical MARD-291 uid (null = no strict counterpart)
  function makeBrand(cfg){
    const groups=cfg.groups,labels=cfg.labels||{},specials=cfg.special||[],uidOf=cfg.uid||null;
    const keys=Object.keys(groups);
    const FULL=[];
    // ONE entry object per color, referenced by BOTH FULL and ORDER: the old
    // code built two separately-literal objects for the same bead, so any
    // `ORDER[i] === FULL[j]` / Set / indexOf-by-reference silently failed
    // even though the business-key convention (compare by .code) held. Codes
    // are unique per brand, so the round-robin below can look the entry up.
    const byCode=new Map();
    keys.forEach(g=>groups[g].forEach(([code,hex])=>{
      const e={code,hex,name:code,series:(labels[g]||g)+'系',special:specials.includes(g)};
      FULL.push(e);byCode.set(code,e);
    }));
    // round-robin across groups => tier subsets stay balanced across color families
    const qs=keys.map(g=>({g,arr:groups[g].slice()}));
    const ORDER=[];let any=true;
    while(any){any=false;for(const q of qs){if(q.arr.length){const [code]=q.arr.shift();ORDER.push(byCode.get(code));any=true}}}
    // special-material-free variant (夜光/珍珠/闪 etc. behave unlike flat colors)
    const ORDER_CLEAN=ORDER.filter(e=>!e.special);
    // strict crosswalk tags: canonical MARD-291 uid per entry (null = none).
    // FULL and ORDER share the same entry objects — one pass tags both
    if(uidOf){FULL.forEach(e=>{e.uid=uidOf(e.code)||null})}
    const STRICT=new Map(); // uid -> this brand's entry (uids are unique per brand)
    FULL.forEach(e=>{if(e.uid!=null&&!STRICT.has(e.uid))STRICT.set(e.uid,e)});
    const strictCount=STRICT.size;
    // flat Lab + chroma via the shared context constructor (same definition
    // the worker/colorscience use — one shape, no drift)
    const CTX=CM.buildPaletteCtx(FULL);
    const LAB=CTX.LAB,CHR=CTX.C;
    // provably-correct two-stage perceptual matcher (ΔE94 coarse scan, then
    // CIEDE2000 on candidates within 4x d*); scratch buffers preallocated
    const match=CM.createMatcher(LAB,CHR);
    function buildPalette(tier,exclude){
      const src=exclude?ORDER_CLEAN:ORDER;
      const n=Math.max(1,Math.min(tier||src.length,src.length));
      return src.slice(0,n)}
    function tiers(exclude){
      const t=cfg.tiers.slice();
      t[t.length-1]=exclude?ORDER_CLEAN.length:ORDER.length;
      return t}
    function nearestLab(L,a,b){
      const best=match(L,a,b);
      if(best<0)return null;
      const o=best*3;
      return {entry:FULL[best],dE:deltaE2000(L,a,b,LAB[o],LAB[o+1],LAB[o+2])}}
    function nearestHex(hex){const rgb=hexToRgb(hex);const lab=rgbToLab(rgb[0],rgb[1],rgb[2]);return nearestLab(lab[0],lab[1],lab[2])}
    // cross-brand conversion, strict-first: same uid = 严格色号对照 (official
    // correspondence / same source swatch); otherwise CIELAB nearest = 近似对照.
    // Pure function of (uid|hex), and the comparison table re-converts the same
    // rows on every open/tab/filter — memoize so repeat renders are instant.
    // BOUNDED (LRU): the cap covers the brand's WHOLE table (FULL.length
    // distinct keys = the largest legit working set — a repeat full-table
    // render asks exactly those keys again, so a 512 cap smaller than the
    // table meant every reopen recomputed everything) plus headroom for
    // arbitrary-hex traffic: nearestHex accepts ARBITRARY hex input, and the
    // LRU (a hit refreshes via delete+re-insert; an insert past the cap drops
    // the oldest key) keeps that path bounded without shrinking the palette set
    const CONVERT_CACHE=new Map(),CONVERT_CACHE_MAX=FULL.length+128;
    function convert(entry){
      if(!entry)return null;
      const key=(entry.uid!=null?'u'+entry.uid+':':'')+entry.hex;
      let r=CONVERT_CACHE.get(key);
      if(r){ // LRU refresh: eviction order must track USE, not first fill
        CONVERT_CACHE.delete(key);CONVERT_CACHE.set(key,r);
        return r;
      }
      if(entry.uid!=null){const t=STRICT.get(entry.uid);if(t)r={entry:t,dE:0,strict:true}}
      if(!r){const n=nearestHex(entry.hex);r={entry:n.entry,dE:n.dE,strict:false}}
      if(CONVERT_CACHE.size>=CONVERT_CACHE_MAX){ // drop the least-recently-used entry
        const k=CONVERT_CACHE.keys().next().value;CONVERT_CACHE.delete(k);
      }
      CONVERT_CACHE.set(key,r);
      return r}
    return Object.assign({},cfg,{FULL,ORDER,LAB,TIERS:cfg.tiers,full:FULL.length,fullClean:ORDER_CLEAN.length,hasSpecial:specials.length>0,strictCount,buildPalette,tiers,nearestLab,nearestHex,convert});
  }

  // uid rules per brand family
  const UID_SELF=c=>c; // MARD-family: code system IS the canonical one
  const UID_YOUKEN=c=>{const m=/^M([A-HM])(\d+)$/.exec(c);return m?m[1]+m[2]:null}; // MA1->A1 … MM15->M15
  const UID_MAP=t=>c=>t[c]||null; // embedded crosswalk table

  const T6=[24,48,72,96,120,168];
  const LIST=[
    makeBrand({id:'mard',name:'MARD',sub:'221 色 · 主流基准',compat:false,groups:MARD_GROUPS,labels:MARD_LABEL,uid:UID_SELF,tiers:T6.concat([221])}),
    makeBrand({id:'doudou',name:'黄豆豆',sub:'221 色 · 与 MARD 通用色号',compat:true,groups:MARD_GROUPS,labels:MARD_LABEL,uid:UID_SELF,tiers:T6.concat([221])}),
    makeBrand({id:'xiaowu',name:'小舞',sub:'221 色 · 与 MARD 通用色号',compat:true,groups:MARD_GROUPS,labels:MARD_LABEL,uid:UID_SELF,tiers:T6.concat([221])}),
    makeBrand({id:'manman',name:'漫漫',sub:'278 色 · 212 色与 MARD 严格对照',compat:false,groups:MANMAN_GROUPS,uid:UID_MAP(MANMAN_UID),tiers:T6.concat([278])}),
    makeBrand({id:'youken',name:'优肯',sub:'408 色 · M 系与 MARD 严格对照',compat:false,groups:YOUKEN_GROUPS,special:['CE','CG','CP'],uid:UID_YOUKEN,tiers:T6.concat([408])}),
    makeBrand({id:'coco',name:'COCO',sub:'291 色 · 特色色严格对照',compat:false,groups:COCO_GROUPS,uid:UID_MAP(COCO_UID),tiers:T6.concat([291])}),
  ];
  const BYID={};LIST.forEach(b=>BYID[b.id]=b);

  // strict-pair liveness across brands: a 严格对照 needs BOTH sides — a uid
  // held by a single brand can never produce a cross-brand conversion, yet it
  // still inflated that brand's strictCount (COCO advertised 60 pairs while
  // only 54 of its uids exist in any other brand; manman carried 1 such dead
  // uid — 7 dead in total). Recount each brand's strictCount over uids held
  // by ≥2 brands. The uid TAGS stay on the entries: they are provenance
  // facts, and a future palette adding the counterpart color revives them.
  const uidBrands=new Map();
  LIST.forEach(b=>{const seen=new Set();
    b.FULL.forEach(e=>{if(e.uid==null||seen.has(e.uid))return;seen.add(e.uid);
      uidBrands.set(e.uid,(uidBrands.get(e.uid)||0)+1)})});
  LIST.forEach(b=>{
    const seen=new Set();let live=0;
    b.FULL.forEach(e=>{if(e.uid==null||seen.has(e.uid))return;seen.add(e.uid);
      if(uidBrands.get(e.uid)>=2)live++});
    b.strictCount=live});

  // ---- cross-brand MIXED palette (混拼) ----
  // A pseudo-brand that unions several real palettes, interleaved
  // round-robin so tier slices stay balanced across brands. Every entry is
  // tagged with its member brand ({brand, brandName}) so stock/shopping/
  // legends can route a bead to the brand you actually buy it from.
  // Deterministic given the id list — 'mix:a+b' rebuilds identically on the
  // server (OG preview) and on restore, so pattern indices stay in sync.
  function makeMixedBrand(ids){
    // compat brands (黄豆豆/小舞 share MARD's exact codes) add nothing to the
    // union — drop them so shopping lists never list the same beads twice;
    // dedupe repeated ids ('mix:mard+mard') so a brand is never unioned twice
    let members=[...new Set(ids)].map(i=>BYID[i]).filter(Boolean).filter(m=>!m.compat);
    if(!members.length)members=[BYID.mard]; // never build an empty union
    const FULL=[],ORDER=[];
    const qs=members.map(m=>({m,arr:m.ORDER.slice()}));
    let any=true; // interleave member ORDERs (balanced color families)
    while(any){any=false;for(const q of qs){if(q.arr.length){const e=q.arr.shift();any=true;
      ORDER.push({code:e.code,hex:e.hex,name:e.code,series:e.series,special:e.special,uid:e.uid||null,brand:q.m.id,brandName:q.m.name})}}}
    members.forEach(m=>m.FULL.forEach(e=>FULL.push({code:e.code,hex:e.hex,name:e.code,series:e.series,special:e.special,uid:e.uid||null,brand:m.id,brandName:m.name})));
    const ORDER_CLEAN=ORDER.filter(e=>!e.special);
    // strict crosswalk propagates from members — but a union may hold the same
    // uid under several brands; keep the FIRST so convert() stays deterministic
    const STRICT=new Map();
    FULL.forEach(e=>{if(e.uid!=null&&!STRICT.has(e.uid))STRICT.set(e.uid,e)});
    // live pairs only: within the union a uid held by exactly ONE bead can
    // never yield a strict conversion (convert()'s own-bead guard skips it),
    // so counting it inflated strictCount without a convertible pair
    const uidHolders=new Map();
    FULL.forEach(e=>{if(e.uid==null)return;const k=e.brand+'/'+e.code;
      if(!uidHolders.has(e.uid))uidHolders.set(e.uid,new Set());
      uidHolders.get(e.uid).add(k)});
    const strictCount=[...uidHolders.values()].filter(s=>s.size>=2).length;
    const CTX=CM.buildPaletteCtx(FULL);
    const LAB=CTX.LAB,CHR=CTX.C;
    const match=CM.createMatcher(LAB,CHR);
    const hasSpecial=members.some(m=>m.hasSpecial);
    const fullAll=FULL.length,fullClean=ORDER_CLEAN.length;
    function buildPalette(tier,exclude){
      const src=exclude?ORDER_CLEAN:ORDER;
      const n=Math.max(1,Math.min(tier||src.length,src.length));
      return src.slice(0,n)}
    function tiers(exclude){
      const base=[96,192,384,504];
      const last=exclude?fullClean:fullAll;
      const t=base.filter(v=>v<last);t.push(last);return t}
    function nearestLab(L,a,b){
      const best=match(L,a,b);
      if(best<0)return null;
      const o=best*3;
      return {entry:FULL[best],dE:deltaE2000(L,a,b,LAB[o],LAB[o+1],LAB[o+2])}}
    function nearestHex(hex){const rgb=hexToRgb(hex);const lab=rgbToLab(rgb[0],rgb[1],rgb[2]);return nearestLab(lab[0],lab[1],lab[2])}
    // strict-first conversion (same uid); a strict target that IS the entry's
    // own bead (same brand+code — STRICT holds the FULL wrapper while palette
    // rows come from the ORDER wrapper, so object identity cannot be used) is
    // skipped so a brand's own bead is never reported as its own cross-brand
    // counterpart. Memoized like the single-brand convert(): pure function of
    // the entry's identity (uid|hex|brand+code — member beads can share a uid
    // AND hex, e.g. manman-P1/coco-M01, but convert differently), re-run per
    // table render — and bounded by the same LRU cap: the union's FULL is the
    // working set (a four-brand union is ~1.2k entries — the old fixed 512
    // cap thrashed on exactly the biggest tables), plus headroom for arbitrary
    // hex traffic (see makeBrand's CONVERT_CACHE note)
    const CONVERT_CACHE=new Map(),CONVERT_CACHE_MAX=fullAll+128;
    function convert(entry){
      if(!entry)return null;
      const key=(entry.uid!=null?'u'+entry.uid+':':'')+entry.hex+':'+entry.brand+'/'+entry.code;
      let r=CONVERT_CACHE.get(key);
      if(r){ // LRU refresh: eviction order must track USE, not first fill
        CONVERT_CACHE.delete(key);CONVERT_CACHE.set(key,r);
        return r;
      }
      if(entry.uid!=null){const t=STRICT.get(entry.uid);if(t&&(t.brand!==entry.brand||t.code!==entry.code))r={entry:t,dE:0,strict:true}}
      if(!r){const n=nearestHex(entry.hex);r={entry:n.entry,dE:n.dE,strict:false}}
      if(CONVERT_CACHE.size>=CONVERT_CACHE_MAX){ // drop the least-recently-used entry
        const k=CONVERT_CACHE.keys().next().value;CONVERT_CACHE.delete(k);
      }
      CONVERT_CACHE.set(key,r);
      return r}
    const names=members.map(m=>m.name).join('+');
    return {id:'mix',name:'混拼',sub:names+' · '+fullAll+' 色联合',
      compat:false,groups:{},labels:{},special:[],mixed:true,
      FULL,ORDER,LAB,TIERS:tiers(false),full:fullAll,fullClean,hasSpecial,strictCount,members:members.map(m=>m.id),
      buildPalette,tiers,nearestLab,nearestHex,convert};
  }

  // live mixed selection (session-wide); 'mix' resolves to this
  const MIX={ids:['mard','manman','youken','coco'],brand:null};
  function refreshMix(){
    const brand=makeMixedBrand(MIX.ids); // drops compat/unknown members
    MIX.ids=brand.members;
    MIX.brand=brand;
    BYID.mix=brand;
    return brand;
  }
  function setMixIds(ids){MIX.ids=ids.slice();return refreshMix()}
  function mixId(){return 'mix:'+MIX.ids.join('+')}
  const MIX_CACHE=new Map(); // explicit 'mix:a+b' forms (save/restore, OG), bounded (LRU-ish)
  const MIX_CACHE_MAX=8;
  function byId(id){
    if(typeof id==='string'&&(id==='mix'||id.startsWith('mix:'))){
      if(id==='mix')return MIX.brand||refreshMix();
      const ids=[...new Set(id.slice(4).split('+'))].filter(x=>BYID[x]&&!BYID[x].compat);
      if(ids.length){
        if(MIX_CACHE.has(id)){ // refresh LRU position
          const b=MIX_CACHE.get(id);MIX_CACHE.delete(id);MIX_CACHE.set(id,b);return b;
        }
        const b=makeMixedBrand(ids);
        if(MIX_CACHE.size>=MIX_CACHE_MAX){ // drop the oldest entry
          const k=MIX_CACHE.keys().next().value;MIX_CACHE.delete(k);
        }
        MIX_CACHE.set(id,b);
        return b;
      }
    }
    return BYID[id]||BYID.mard;
  }

// The ACTIVE palette no longer lives here as a mutable global — colorscience.js
// (the palette runtime) owns it; app init seeds it with the MARD-96 default.
export const DEFAULT_BRAND_ID='mard', DEFAULT_TIER=96;

export {LIST,BYID,byId,hexToRgb,rgbToLab,makeMixedBrand,setMixIds,refreshMix,mixId,MIX};
