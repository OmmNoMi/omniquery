import { ref, computed, watch } from "vue";

const CORE_HINDI = {
  // an OmniQuery Project's status, as the project page badge shows it (#16); "Completed" is below
  "Show": "दिखाएँ",
  "Syncing...": "सिंक हो रहा है...",
  "Sync Queue": "कतार सिंक करें",
  "Export": "निर्यात",
  "No records found in device memory.": "इस डिवाइस पर कोई फ़ॉर्म नहीं है।",
  "No records match the selected filter.": "इस फ़िल्टर में कोई फ़ॉर्म नहीं है।",
  "Completed surveys, offline queue submissions, and saved drafts will appear here.": "पूरे किए गए सर्वेक्षण, भेजे जाने वाले फ़ॉर्म और सहेजे गए प्रारूप यहाँ दिखेंगे।",
  "Multiple sync failures. Please check survey values before retrying.": "सिंक कई बार विफल हुआ। दोबारा भेजने से पहले उत्तर जाँच लें।",
  "Retry Sync": "फिर से सिंक करें",
  "Resume Draft": "प्रारूप जारी रखें",
  "View Answers": "उत्तर देखें",
  "Discard": "हटाएँ",
  "Copy JSON": "JSON कॉपी करें",
  "Sync completed!": "सिंक पूरा हुआ!",
  "All": "सभी",
  "Today": "आज",
  "Drafts": "प्रारूप",
  "In Queue": "कतार में",
  "Needs Review": "जाँच चाहिए",
  "Synced": "सिंक हो गया",
  "Yesterday": "कल",
  "1 answer": "1 उत्तर",
  "{0} answers": "{0} उत्तर",
  "Upload attempts: {0}": "अपलोड के प्रयास: {0}",
  "Copied": "कॉपी हो गया",
  "ZIP Archive": "ZIP फ़ाइल",
  "Spreadsheet (CSV)": "स्प्रेडशीट (CSV)",
  "JSON Backup": "JSON बैकअप",
  "Copy All JSON": "पूरा JSON कॉपी करें",
  "Prune Old Synced Data": "पुराने सिंक हुए फ़ॉर्म हटाएँ",
  "Removes synced forms older than 30 days": "30 दिन से पुराने सिंक हुए फ़ॉर्म हटाता है",
  "Storage already compact. Zero old records required cleanup.": "हटाने के लिए कोई पुराना फ़ॉर्म नहीं है।",
  "Welcome,": "स्वागत है,",
  "In-Progress Draft": "अधूरा प्रारूप",
  "Last saved": "पिछली बार सहेजा:",
  "Resume editing this saved draft": "इस सहेजे हुए प्रारूप को आगे भरें",
  "Review the forms your team has submitted.": "आपकी टीम के जमा किए फ़ॉर्म की समीक्षा करें।",
  "The review queue needs internet.": "समीक्षा कतार के लिए इंटरनेट चाहिए।",
  "Go to Review Queue": "समीक्षा कतार खोलें",
  "Filled Forms": "भरे हुए फ़ॉर्म",
  "Target reached!": "लक्ष्य पूरा हुआ!",
  "Queue": "कतार",
  "Pending sync": "सिंक होना बाकी",
  "All synced": "सब सिंक हो गया",
  "In progress": "जारी है",
  "None pending": "कोई बाकी नहीं",
  "Total": "कुल",
  "Approved": "स्वीकृत",
  "Submitted records": "जमा किए फ़ॉर्म",
  "recently": "हाल ही में",
  "just now": "अभी",
  "{0} min ago": "{0} मिनट पहले",
  "{0} h ago": "{0} घंटे पहले",
  "Project {0} of {1}": "प्रोजेक्ट {0} / {1}",
  "Change project": "प्रोजेक्ट बदलें",
  "All Downloaded Offline": "सभी ऑफ़लाइन डाउनलोड हो गए",
  "Downloading...": "डाउनलोड हो रहा है...",
  "Download offline": "ऑफ़लाइन डाउनलोड करें",
  "Start a fresh blank survey without discarding saved drafts": "सहेजे गए प्रारूप हटाए बिना नया सर्वेक्षण शुरू करें",
  "Overall Form Progress": "फ़ॉर्म की कुल प्रगति",
  "Click to view & sync": "देखने और सिंक करने के लिए क्लिक करें",
  "Recording Live": "रिकॉर्डिंग चालू है",
  "Muted": "म्यूट है",
  "Sign in with your OmniQuery surveyor or admin account": "अपने OmniQuery सर्वेक्षक या एडमिन खाते से साइन इन करें",
  "Settings & Configuration": "सेटिंग्स",
  "OmniQuery Admin": "OmniQuery एडमिन",
  "OmniQuery Manager": "OmniQuery प्रबंधक",
  "Field Surveyor": "फ़ील्ड सर्वेक्षक",
  "Public Respondent": "सार्वजनिक उत्तरदाता",
  "Available Surveys": "उपलब्ध सर्वेक्षण",
  "No surveys match \"{0}\"": "\"{0}\" से कोई सर्वेक्षण नहीं मिला",
  "Draft": "प्रारूप",
  "Active": "सक्रिय",
  "Archived": "संग्रहीत",
  "Back to Dashboard": "डैशबोर्ड पर वापस जाएँ",
  "Breakdown table": "विवरण तालिका",
  // the heading over the grid a question sits under (#140)
  "Main table question": "मुख्य तालिका प्रश्न",
  "Download for Offline": "ऑफ़लाइन के लिए डाउनलोड करें",
  "Field SOPs & Protocols": "फ़ील्ड SOP और प्रोटोकॉल",
  "Loaded survey": "सर्वेक्षण लोड हुआ",
  "No published surveys found for this project": "इस परियोजना के लिए कोई प्रकाशित सर्वेक्षण नहीं मिला",
  "Offline Mode": "ऑफ़लाइन मोड",
  "Please check with your field supervisor or reload your template list.": "कृपया अपने फ़ील्ड पर्यवेक्षक से पूछें या अपनी सर्वेक्षण सूची फिर से लोड करें।",
  "Pre-cache survey questions so you can fill it without internet": "सर्वेक्षण के प्रश्न पहले से सहेजें ताकि आप इसे बिना इंटरनेट के भर सकें",
  "Project Details": "परियोजना विवरण",
  "Q": "प्र",
  "Ready Offline": "ऑफ़लाइन तैयार",
  "Needs internet to download": "डाउनलोड के लिए इंटरनेट चाहिए",
  "Select a survey to start collecting field data": "फ़ील्ड डेटा एकत्र करना शुरू करने के लिए एक सर्वेक्षण चुनें",
  "Standard Field Investigator Protocol": "मानक फ़ील्ड अन्वेषक प्रोटोकॉल",
  "Standard Operating Procedures": "मानक संचालन प्रक्रियाएँ",
  "Supervisor Helpline": "पर्यवेक्षक हेल्पलाइन",
  "Survey": "सर्वेक्षण",
  "Survey questions and schema downloaded in device memory": "सर्वेक्षण के प्रश्न और ढाँचा डिवाइस में सहेजे गए",
  "Surveys Assigned": "सौंपे गए सर्वेक्षण",
  "Surveys in this Project": "इस परियोजना के सर्वेक्षण",
  "{0} surveys today": "आज {0} सर्वेक्षण",
  "1 survey today": "आज 1 सर्वेक्षण",
  "On this device": "इस डिवाइस पर",
  "1 unfinished or unsent record from another account is kept on this device. Sign in with that account to see or send it.": "किसी दूसरे खाते का 1 अधूरा या न भेजा गया रिकॉर्ड इस डिवाइस पर सुरक्षित है। उसे देखने या भेजने के लिए उसी खाते से साइन इन करें।",
  "{0} unfinished or unsent records from another account are kept on this device. Sign in with that account to see or send them.": "किसी दूसरे खाते के {0} अधूरे या न भेजे गए रिकॉर्ड इस डिवाइस पर सुरक्षित हैं। उन्हें देखने या भेजने के लिए उसी खाते से साइन इन करें।",
  "{0} records": "{0} रिकॉर्ड",
  "1 record": "1 रिकॉर्ड",
  "{0} left for target": "लक्ष्य के लिए {0} शेष",
  "Surveys": "सर्वेक्षण सूची",
  "Start survey": "सर्वेक्षण शुरू करें",
  // the draft card resumes, the catalog card starts anew (#18)
  "Resume survey": "सर्वेक्षण जारी रखें",
  "Start new": "नया शुरू करें",
  "Required": "आवश्यक",
  "Start survey →": "सर्वेक्षण शुरू करें →",
  "Select an active field survey to begin recording responses.": "प्रतिक्रियाएं दर्ज करने के लिए सक्रिय सर्वेक्षण चुनें।",
  "Workspaces": "कार्यक्षेत्र",
  "All Workspaces": "सभी कार्यक्षेत्र",
  "Projects": "परियोजनाएं",
  "All Projects": "सभी परियोजनाएं",
  "Search surveys...": "सर्वेक्षण खोजें...",
  "Search surveys": "सर्वेक्षण खोजें",
  "Clear search": "खोज साफ़ करें",
  "Answer {0} first. These choices depend on it.": "पहले {0} का उत्तर दें। ये विकल्प उसी पर निर्भर हैं।",
  "Answer the question these choices depend on first.": "पहले वह प्रश्न भरें जिस पर ये विकल्प निर्भर हैं।",
  "There are no choices for {0}.": "{0} के लिए कोई विकल्प नहीं है।",
  "Project details": "प्रोजेक्ट विवरण",
  "Project details and training materials": "प्रोजेक्ट विवरण और प्रशिक्षण सामग्री",
  "Loading...": "लोड हो रहा है...",
  "Survey submitted": "सर्वेक्षण सफलतापूर्वक दर्ज",
  "Response recorded successfully in offline queue.": "प्रतिक्रिया ऑफ़लाइन कतार में सफलतापूर्वक दर्ज कर ली गई है।",
  "New response": "नया प्रपत्र भरें",
  "All surveys": "सभी सर्वेक्षण",
  "This survey has no questions yet": "इस सर्वेक्षण में अभी कोई प्रश्न नहीं है",
  "Ask your project manager to add its questions. You can fill in another survey meanwhile.": "अपने परियोजना प्रबंधक से इसमें प्रश्न जोड़ने को कहें। तब तक आप दूसरा सर्वेक्षण भर सकते हैं।",
  "Ask the person who sent you this link to check the survey.": "जिसने आपको यह लिंक भेजा है, उनसे सर्वेक्षण की जाँच करने को कहें।",
  "Section": "अनुभाग",
  "of": "का",
  "Capture GPS": "जीपीएस लें",
  "Location captured": "स्थान दर्ज हुआ",
  "Time": "समय",
  "Yes": "हाँ",
  "No": "नहीं",
  "Completed": "पूर्ण",
  "Previous": "पिछला",
  "Next": "अगला",
  "Save Offline": "ऑफ़लाइन सहेजें",
  "Submit Survey": "सर्वेक्षण जमा करें",
  "Submitting...": "जमा हो रहा है...",
  "Online": "ऑनलाइन",
  "Offline": "ऑफ़लाइन",
  "Offline ready": "ऑफ़लाइन तैयार",
  "Waiting to upload": "अपलोड के लिए प्रतीक्षारत",
  "Pending": "प्रतीक्षारत",
  "Survey Responses": "सर्वेक्षण प्रतिक्रियाएं",
  "Sync Now": "अभी सिंक करें",
  "Close": "बंद करें",
  "Exit Form": "प्रपत्र से बाहर निकलें",
  "Exit Survey?": "सर्वेक्षण से बाहर निकलें?",
  "Your responses are saved in offline drafts. Return to the survey list?": "आपकी प्रविष्टियां ड्राफ्ट में सुरक्षित हैं। क्या आप सर्वेक्षण सूची में जाना चाहते हैं?",
  "Stay": "यहीं रहें",
  "Exit": "बाहर निकलें",
  "Grid": "ग्रिड",
  "Dropdown": "ड्रॉपडाउन",
  "Choice layout": "विकल्प लेआउट",
  "Direct Grid": "प्रत्यक्ष ग्रिड",
  "Search Dropdown": "खोज ड्रॉपडाउन",
  "This field is required": "यह फ़ील्ड अनिवार्य है",
  // a Phone question (#22)
  "Phone": "फ़ोन नंबर",
  "Enter a 10-digit mobile number": "10 अंकों का मोबाइल नंबर दर्ज करें",
  "Enter 10-digit mobile number": "10 अंकों का मोबाइल नंबर दर्ज करें",
  // what an empty required question asks for (#23)
  "Choose {0}": "{0} चुनें",
  "Enter {0}": "{0} दर्ज करें",
  "Choose an answer": "एक उत्तर चुनें",
  "Enter an answer": "उत्तर दर्ज करें",
  "Capture the location": "लोकेशन दर्ज करें",
  "Saved offline": "ऑफ़लाइन सुरक्षित किया गया",
  "No active surveys available.": "कोई सक्रिय सर्वेक्षण उपलब्ध नहीं है।",
  "Check your network connection or permissions.": "अपना नेटवर्क कनेक्शन या अनुमतियां जांचें।",
  "You are not assigned to a project yet. Ask your supervisor.": "आपको अभी किसी परियोजना में नहीं जोड़ा गया है। अपने पर्यवेक्षक से पूछें।",
  "Text size": "अक्षर आकार",
  "Sections": "अनुभाग",
  "Questions": "प्रश्न",
  "My Account": "मेरा खाता",
  "My Account needs internet": "मेरा खाता खोलने के लिए इंटरनेट चाहिए",
  "Guest Surveyor": "अतिथि सर्वेक्षक",
  // #44 copy. Also in hi.po; the PWA reads only this table until it loads hi.po for its own language (ROADMAP)
  "Offline sync queue": "ऑफ़लाइन सिंक कतार",
  "{0} pending submissions saved on this device": "इस डिवाइस पर {0} प्रविष्टियाँ अपलोड के लिए सहेजी गई हैं",
  "These records are saved safely on this device. When you are online, tap Sync all records now to upload them.": "ये रिकॉर्ड इस डिवाइस पर सुरक्षित हैं। ऑनलाइन होने पर इन्हें अपलोड करने के लिए सभी रिकॉर्ड अभी सिंक करें दबाएँ।",
  "Sync all records now": "सभी रिकॉर्ड अभी सिंक करें",
  "{0} pending responses": "{0} प्रतिक्रियाएँ बाकी",
  "Fill again": "फिर से भरें",
  "Discard saved draft?": "सहेजा गया ड्राफ़्ट हटाएँ?",
  "This draft will be removed from this device. This cannot be undone.": "यह ड्राफ़्ट इस डिवाइस से हटा दिया जाएगा। इसे वापस नहीं लाया जा सकता।",
  "Discard draft": "ड्राफ़्ट हटाएँ",
  "Keep draft": "ड्राफ़्ट रखें",
  "Could not discard the draft: {0}": "ड्राफ़्ट नहीं हटाया जा सका: {0}",
  "Sync failed: {0}": "सिंक विफल: {0}",
  "Could not copy: {0}": "कॉपी नहीं हो सका: {0}",
  "Survey response code": "सर्वेक्षण प्रतिक्रिया कोड",
  "Copy code": "कोड कॉपी करें",
  "Response code copied": "प्रतिक्रिया कोड कॉपी हो गया",
  "Not uploaded yet. The interview is kept on this device and will be sent later.": "अभी अपलोड नहीं हुआ। साक्षात्कार इस डिवाइस पर सुरक्षित है और बाद में भेजा जाएगा।",
  "This interview was started under another sign-in, so the server cannot accept it from yours. Your answers are kept on this device. Ask your manager for help.": "यह साक्षात्कार किसी दूसरे साइन-इन से शुरू हुआ था, इसलिए सर्वर इसे आपके साइन-इन से स्वीकार नहीं कर सकता। आपके उत्तर इस डिवाइस पर सुरक्षित हैं। अपने प्रबंधक से मदद लें।",
  "The server is not accepting this interview": "सर्वर यह साक्षात्कार स्वीकार नहीं कर रहा है",
  "The server refused this interview again.": "सर्वर ने यह साक्षात्कार फिर से अस्वीकार किया।",
  "The server refused this interview. All the answers are still on this device.": "सर्वर ने यह साक्षात्कार अस्वीकार किया। सभी उत्तर अभी भी इस डिवाइस पर हैं।",
  "The server gave no reason.": "सर्वर ने कोई कारण नहीं बताया।",
  "Interview not accepted": "साक्षात्कार स्वीकार नहीं हुआ",
  "Why it was refused": "अस्वीकार होने का कारण",
  "Send again": "फिर से भेजें",
  "Refused": "अस्वीकृत",
  "Export failed: {0}": "निर्यात विफल: {0}",
  "CSV export failed: {0}": "CSV निर्यात विफल: {0}",
  "ZIP export failed: {0}": "ZIP निर्यात विफल: {0}",
  "Cleaned up {0} old synced responses to free local storage": "स्थानीय स्टोरेज खाली करने के लिए {0} पुरानी सिंक की गई प्रतिक्रियाएँ हटाई गईं",
  "This survey is not yet downloaded on your device. Please connect to the internet once to download it.": "यह सर्वेक्षण अभी आपके डिवाइस पर डाउनलोड नहीं हुआ है। इसे डाउनलोड करने के लिए एक बार इंटरनेट से जुड़ें।",
  "Survey synced to server successfully!": "सर्वेक्षण सर्वर पर सिंक हो गया!",
  "Return to Home": "होम पर लौटें",
  "Pending Offline Responses": "लंबित ऑफ़लाइन उत्तर",
  "Mute microphone": "माइक्रोफ़ोन म्यूट करें",
  "Unmute / record microphone": "माइक्रोफ़ोन चालू करें / रिकॉर्ड करें",
  "Microphone access is blocked": "माइक्रोफ़ोन की अनुमति बंद है",
  "Allow microphone access for this site in your browser settings, then tap the microphone again.": "ब्राउज़र की सेटिंग में इस साइट को माइक्रोफ़ोन की अनुमति दें, फिर माइक्रोफ़ोन दोबारा दबाएँ।",
  "Recording is not available": "रिकॉर्डिंग उपलब्ध नहीं है",
  "This browser cannot record audio. The survey still saves without a recording.": "यह ब्राउज़र ऑडियो रिकॉर्ड नहीं कर सकता। सर्वेक्षण बिना रिकॉर्डिंग के भी सहेजा जाएगा।",
  "No microphone found": "कोई माइक्रोफ़ोन नहीं मिला",
  "Connect a microphone, then tap the microphone again.": "माइक्रोफ़ोन जोड़ें, फिर माइक्रोफ़ोन दोबारा दबाएँ।",
  "Could not start the microphone": "माइक्रोफ़ोन चालू नहीं हो सका",
  "Another app may be using it. Close that app, then tap the microphone again.": "शायद कोई दूसरा ऐप इसका उपयोग कर रहा है। उस ऐप को बंद करें, फिर माइक्रोफ़ोन दोबारा दबाएँ।",
  "Dismiss": "हटाएँ",
  "Location access is blocked": "लोकेशन की अनुमति बंद है",
  "Allow location access for this site in your browser settings, then tap Retry GPS.": "ब्राउज़र की सेटिंग में इस साइट को लोकेशन की अनुमति दें, फिर जीपीएस पुनः प्रयास दबाएँ।",
  "Location unavailable": "लोकेशन उपलब्ध नहीं है",
  "Turn on location on this device, then tap Retry GPS.": "इस डिवाइस पर लोकेशन चालू करें, फिर जीपीएस पुनः प्रयास दबाएँ।",
  "Location timed out": "लोकेशन मिलने में समय समाप्त हो गया",
  "Move to an open spot or near a window, then tap Retry GPS.": "खुली जगह या खिड़की के पास जाएँ, फिर जीपीएस पुनः प्रयास दबाएँ।",
  "Location is not supported": "लोकेशन समर्थित नहीं है",
  "This browser cannot share a location. The interview still saves without one.": "यह ब्राउज़र लोकेशन साझा नहीं कर सकता। साक्षात्कार बिना लोकेशन के भी सहेजा जाएगा।",
  "Retry GPS": "जीपीएस पुनः प्रयास",
  "Capturing GPS...": "जीपीएस खोज रहे हैं...",
  "Close settings": "सेटिंग्स बंद करें",
  "Previous project": "पिछला प्रोजेक्ट",
  "Next project": "अगला प्रोजेक्ट",
  "Download all for offline": "ऑफ़लाइन के लिए सभी डाउनलोड करें",
  "Select options": "विकल्प चुनें",
  "Clear selection": "चयन साफ़ करें",
  "Decrease": "घटाएँ",
  "Increase": "बढ़ाएँ",
  "{0} of {1}": "{1} में से {0}",
  "Download all survey templates for this project so they can be filled offline": "इस प्रोजेक्ट के सभी सर्वे टेम्पलेट डाउनलोड करें ताकि उन्हें ऑफ़लाइन भरा जा सके",
  "Language": "भाषा",
  "Theme": "थीम",
  "Light": "हल्की",
  "Dark": "गहरी",
  "System": "सिस्टम",
  "Done": "हो गया",
  "Session expired": "सत्र समाप्त हो गया",
  "Sign in again to upload 1 interview": "1 साक्षात्कार अपलोड करने के लिए फिर से साइन इन करें",
  "Sign in again to upload {0} interviews": "{0} साक्षात्कार अपलोड करने के लिए फिर से साइन इन करें",
  "Sign in": "साइन इन करें",
  "Interview not saved": "साक्षात्कार सहेजा नहीं गया",
  "The interview could not be saved on this device. Storage may be full. Please try again.": "साक्षात्कार इस डिवाइस पर सहेजा नहीं जा सका। स्टोरेज भर गया हो सकता है। कृपया फिर से प्रयास करें।",
  "Try again": "फिर से प्रयास करें",
  // a range question with no answer yet (#21)
  "Not answered": "उत्तर नहीं दिया गया",
  // src/utils/answerComparison.js, for a comparison rule with no message (#159)
  "This answer does not fit with an earlier answer": "यह उत्तर पहले दिए गए उत्तर से मेल नहीं खाता",
  // src/utils/dateRules.js, for a date outside the question's limits
  "Choose today or an earlier date": "आज या उससे पहले की तारीख चुनें",
  "Choose {0} or an earlier date": "{0} या उससे पहले की तारीख चुनें",
  "Choose today or a later date": "आज या उसके बाद की तारीख चुनें",
  "Choose {0} or a later date": "{0} या उसके बाद की तारीख चुनें",
  // focus mode and the survey mode menu, which field surveyors use on a phone
  "Focus mode": "फ़ोकस मोड",
  "Exit focus mode": "फ़ोकस मोड से बाहर निकलें",
  "Question {0} of {1}": "प्रश्न {0} / {1}",
  "Finish": "समाप्त करें",
  "Survey mode": "सर्वेक्षण मोड",
  "Survey options": "सर्वेक्षण विकल्प",
  "Standard": "सामान्य",
  "Auto advance": "अपने-आप अगला",
  "Next question on answer": "उत्तर देते ही अगला प्रश्न",
  "Full form": "पूरा प्रपत्र",
  "Show all fields (incl. N/A)": "सभी प्रश्न दिखाएँ (लागू नहीं वाले भी)",
  "Focus form": "फ़ोकस प्रपत्र",
  "One-by-one popup card": "एक-एक करके प्रश्न कार्ड",
  "Full (auto)": "पूरा (अपने-आप)",
};

const initialLang = (typeof window !== "undefined" && localStorage.getItem("omniquery_lang")) || "hi";
const currentLang = ref(initialLang);
// the languages the open survey is offered in: its template's, else its project's, else these two.
// The compiled schema carries them as supported_languages and default_language
const supportedLanguages = ref([
  { code: "en", label: "English", is_default: false },
  { code: "hi", label: "हिन्दी", is_default: true },
]);
// { [language]: { [text]: translation } }, for a language the site has no hi.po-style file for
const translationCache = ref({});
// the language of window.__messages: the account's Frappe language, which the server also puts on
// <html lang>. Read before the watch below changes it
const siteLang = typeof document !== "undefined" ? document.documentElement.lang : "";
// <html lang> names the language on screen, so screen readers pick the right voice (#45).
// The server renders it from the Frappe language for the loading screen. Every language a project
// offers today is left-to-right; an Urdu or Kashmiri project would need dir="rtl" (ROADMAP).
if (typeof document !== "undefined") {
  watch(
    currentLang,
    (lang) => {
      document.documentElement.lang = lang;
      document.documentElement.dir = "ltr";
    },
    { immediate: true, flush: "sync" }
  );
}

function fillPlaceholders(text, args) {
  if (!args) return text;
  return text.replace(/\{(\d+)\}/g, (match, i) => (args[i] === undefined ? match : String(args[i])));
}

export function useTranslation() {
  // same signature as Frappe's __(text, replace): "{0}" placeholders are filled from args
  function __(text, args) {
    if (!text) return "";
    return fillPlaceholders(translate(text), args);
  }

  function translate(text) {
    const live = siteTranslation(text);
    return live === text ? builtIn(text) : live;
  }

  const builtIn = (text) => (currentLang.value === "hi" && CORE_HINDI[text]) || text;

  function siteTranslation(text, useSiteMessages = true) {
    const lang = currentLang.value;
    if (lang === "en") return text;
    const cached = translationCache.value[lang] || {};
    const globalDict = (useSiteMessages && typeof window !== "undefined" && window.__messages) || {};
    return cached[text] || globalDict[text] || text;
  }

  // the next of the survey's languages, back to the first after the last
  function toggleLanguage() {
    const codes = supportedLanguages.value.map((language) => language.code);
    if (codes.length < 2) return;
    setLanguage(codes[(codes.indexOf(currentLang.value) + 1) % codes.length]);
  }

  function setLanguage(lang) {
    if (!lang) return;
    currentLang.value = lang;
    if (typeof window !== "undefined") {
      localStorage.setItem("omniquery_lang", currentLang.value);
    }
  }

  // langs are the schema's supported_languages ({ code, label, is_default }); a surveyor whose language
  // the survey does not offer is moved to its default
  function setSupportedLanguages(langs, defaultLang = null) {
    if (!Array.isArray(langs) || !langs.length) return;
    supportedLanguages.value = langs.map((language) => ({
      code: language.code,
      label: language.label || language.code,
      is_default: Boolean(language.is_default),
    }));
    if (supportedLanguages.value.some((language) => language.code === currentLang.value)) return;
    const fallback = supportedLanguages.value.find((language) => language.is_default) || supportedLanguages.value[0];
    setLanguage(defaultLang || fallback.code);
  }

  function setLanguageTranslations(langCode, dict) {
    if (!langCode || !dict) return;
    translationCache.value[langCode] = { ...(translationCache.value[langCode] || {}), ...dict };
  }

  // a template's text in the surveyor's language. translations is the schema's *_translations map,
  // { [language]: text }: the survey's own wording, so it comes first. It holds the text itself where
  // there is no translation; then the text goes through __(), a site Translation or hi.po included,
  // unless the account's Frappe language is not the one chosen: a Hindi account must not see Hindi in
  // a Marwari survey. compiled is its *_translated field, frappe._(text) run once when the template
  // was submitted, so in the submitter's language, not the surveyor's: it is the fallback only in
  // Hindi, and only when it differs from the text (#140, #165). The app's own words come last: a survey's
  // "Yes" may be worded another way
  function localise(text, compiled, translations) {
    const source = text === null || text === undefined ? "" : String(text);
    const lang = currentLang.value;
    const own = translations && translations[lang];
    if (typeof own === "string" && own && own !== source) return own;
    const live = siteTranslation(source, !siteLang || siteLang === lang);
    if (live !== source) return live;
    if (lang === "hi" && typeof compiled === "string" && compiled && compiled !== source) return compiled;
    return builtIn(source);
  }

  function getQuestionLabel(question) {
    if (!question) return "";
    if (currentLang.value === "hi" && question.label_hi) return question.label_hi;
    return localise(
      question.label || question.label_en || question.question_code || "",
      question.label_translated,
      question.label_translations
    );
  }

  // a question's or a section's description
  function getDescription(item) {
    return localise(item?.description, item?.description_translated, item?.description_translations);
  }

  // an answer comparison's message (#159), picked as a question's label is
  function getRuleMessage(rule) {
    const text = (key) => (typeof rule?.[key] === "string" ? rule[key] : "");
    if (currentLang.value === "hi" && text("message_hi")) return text("message_hi");
    return localise(text("message"), text("message_translated"));
  }

  function getSectionTitle(section) {
    if (!section) return "";
    if (currentLang.value === "hi" && section.section_title_hi) return section.section_title_hi;
    return localise(section.section_title, section.section_title_translated, section.section_title_translations);
  }

  // a choice from choiceOptions in src/utils/cascadingOptions.js: its authored label, compiled
  // translation and per-language translations
  function getOptionLabel(choice) {
    return localise(choice?.label, choice?.compiled, choice?.translations);
  }

  return {
    __,
    currentLang,
    supportedLanguages,
    toggleLanguage,
    setLanguage,
    setSupportedLanguages,
    setLanguageTranslations,
    getQuestionLabel,
    getDescription,
    getRuleMessage,
    getSectionTitle,
    getOptionLabel,
  };
}
