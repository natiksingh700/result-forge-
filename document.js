document.addEventListener('DOMContentLoaded', async () => {
    const deviceKey=window.rfDeviceKey||((x)=>x);
    const lastRole=localStorage.getItem(deviceKey('rfLastDeviceRole'));
    if(document.documentElement.classList.contains('rf-android-app')&&!new URLSearchParams(location.search).has('portal')&&['staff','student'].includes(lastRole)&&!localStorage.getItem(deviceKey('rfMemberLogoutPending:'+lastRole))){
        location.replace((window.rfBrand?.route||((x)=>x))('/role-portal.html?role='+lastRole));return;
    }
    // --- Theme Toggle Logic ---
    const themeToggleBtn = document.getElementById('themeToggleBtn');
    const themeIcon = document.getElementById('themeIcon');
    
    function setTheme(isDark) {
        if(isDark) {
            document.documentElement.setAttribute('data-theme', 'dark');
            if(themeIcon) {
                themeIcon.classList.remove('ph-moon');
                themeIcon.classList.add('ph-sun');
            }
            localStorage.setItem('school_theme', 'dark');
        } else {
            document.documentElement.removeAttribute('data-theme');
            if(themeIcon) {
                themeIcon.classList.remove('ph-sun');
                themeIcon.classList.add('ph-moon');
            }
            localStorage.setItem('school_theme', 'light');
        }
    }
    
    // Load saved theme
    if(localStorage.getItem('school_theme') === 'dark') {
        setTheme(true);
    }
    
    if(themeToggleBtn) {
        themeToggleBtn.addEventListener('click', () => {
            const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
            setTheme(!isDark);
        });
    }

    // --- Auto Session Logic ---
    const sessionInput = document.getElementById('sessionYear');
    if (sessionInput && !sessionInput.value) {
        const year=window.rfCalendar.startYear();
        sessionInput.value=year+'-'+(year+1);
    }

    // Authentication Logic
    const authWrapper = document.getElementById('authWrapper');
    const mainAppWrapper = document.getElementById('mainAppWrapper');
    const loginView = document.getElementById('loginView');
    const signUpView = document.getElementById('signUpView');
    const forgotPasswordView = document.getElementById('forgotPasswordView');
    
    const loginForm = document.getElementById('loginForm');
    const signUpForm = document.getElementById('signUpForm');
    const forgotPasswordForm = document.getElementById('forgotPasswordForm');
    
    const showSignUpBtn = document.getElementById('showSignUpBtn');
    const showLoginBtn = document.getElementById('showLoginBtn');
    const showForgotBtn = document.getElementById('showForgotBtn');
    const backToLoginBtn = document.getElementById('backToLoginBtn');
    
    const logoutBtn = document.getElementById('logoutBtn');

    // Toggle Auth Views
    function hideAllAuthViews() {
        loginView.classList.add('hidden');
        signUpView.classList.add('hidden');
        forgotPasswordView.classList.add('hidden');
    }

    if(showSignUpBtn) {
        showSignUpBtn.addEventListener('click', (e) => {
            e.preventDefault();
            hideAllAuthViews();
            signUpView.classList.remove('hidden');
        });
    }
    if(showLoginBtn) {
        showLoginBtn.addEventListener('click', (e) => {
            e.preventDefault();
            hideAllAuthViews();
            loginView.classList.remove('hidden');
        });
    }
    if(showForgotBtn) {
        showForgotBtn.addEventListener('click', (e) => {
            e.preventDefault();
            hideAllAuthViews();
            forgotPasswordView.classList.remove('hidden');
        });
    }
    if(backToLoginBtn) {
        backToLoginBtn.addEventListener('click', (e) => {
            e.preventDefault();
            hideAllAuthViews();
            loginView.classList.remove('hidden');
        });
    }

    // Helper for auth users db (Deprecated, now using backend)
    // function getAuthDb() ...
    // function saveAuthDb() ...

    let currentDbState = [],currentRosterVersion=null,rosterWritePending=false,editingRosterVersion=null;
    function acceptRoster(students,version){
        if(!Array.isArray(students)||typeof version!=='string')throw Error('Student roster could not be synchronized. Refresh the page.');
        const previous=new Map(currentDbState.map(s=>[String(s.id),s]));
        currentDbState=students.map(row=>{
            // Keep references used by result/fee screens, but remove fields no longer on the server.
            const local=previous.get(String(row.id));if(!local)return row;
            for(const k of Object.keys(local))if(!Object.hasOwn(row,k))delete local[k];
            return Object.assign(local,row);
        });
        currentRosterVersion=version;
        return currentDbState;
    }
    async function fetchRoster(){
        const before=currentRosterVersion;
        if(rosterWritePending)throw Error('A student save is running. Try refreshing after it finishes.');
        const r=await apiFetch('/api/students');
        if(!r.ok)throw Error('Could not load student records.');
        const students=await r.json();
        // A delayed reader must not replace the snapshot of a newer local write.
        if(rosterWritePending||before!==currentRosterVersion)return currentDbState;
        return acceptRoster(students,r.headers.get('X-Roster-Version'));
    }
    function requireRosterVersion(version=currentRosterVersion){
        if(!version)throw Error('Student records are still loading. Refresh the page and try again.');
        return {'X-Roster-Version':version};
    }


    // Treat Roman numeral class labels in older imports as the matching app class.
    function normalizeClassValue(value) {
        const raw = String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
        const romanClasses = {
            I: '1ST', II: '2ND', III: '3RD', IV: '4TH', V: '5TH',
            VI: '6TH', VII: '7TH', VIII: '8TH', IX: '9TH', X: '10TH',
            '1': '1ST', '2': '2ND', '3': '3RD', '4': '4TH', '5': '5TH',
            '6': '6TH', '7': '7TH', '8': '8TH', '9': '9TH', '10': '10TH'
        };
        return romanClasses[raw] || raw;
    }

    const adminLogoutKey=deviceKey('rfAdminLogoutPending');
    let adminResumePromise=null;
    async function resumeAdmin(){
        if(localStorage.getItem(adminLogoutKey))return false;
        if(adminResumePromise)return adminResumePromise;
        adminResumePromise=(async()=>{
            const expected=sessionStorage.getItem('currentUser');
            const r=await fetch('/api/auth/resume',{method:'POST',cache:'no-store'});
            if(r.status===401)return false;
            if(r.status===423){const d=await r.json().catch(()=>({}));if(sessionStorage.getItem('currentUser')!==expected)return false;sessionStorage.removeItem('currentUser');sessionStorage.removeItem('authToken');if(localStorage.getItem(deviceKey('rfLastDeviceRole'))==='admin')localStorage.removeItem(deviceKey('rfLastDeviceRole'));if(d.error)sessionStorage.setItem('rfSchoolAccessMessage',d.error);return false;}
            if(!r.ok)throw Error('Session service temporarily unavailable.');
            const d=await r.json();
            if(localStorage.getItem(adminLogoutKey)||sessionStorage.getItem('currentUser')!==expected||!d.email||!d.token||(expected&&expected!==d.email))return false;
            sessionStorage.setItem('currentUser',d.email);sessionStorage.setItem('authToken',d.token);localStorage.setItem(deviceKey('rfLastDeviceRole'),'admin');return true;
        })().finally(()=>{adminResumePromise=null;});
        return adminResumePromise;
    }
    // Credential bulk requests may renew a same-school bearer without restarting their operation.
    window.rfResumeAdminSession=resumeAdmin;
    async function apiFetch(url, options = {}) {
        const request=()=>{const token=sessionStorage.getItem('authToken'),headers={...(options.headers||{})};if(token)headers.Authorization='Bearer '+token;return fetch(url,{...options,headers});};
        let response=await request();
        if(response.status===401){
            try{if(await resumeAdmin())response=await request();}catch{return response;}
            if(response.status===401){
                sessionStorage.removeItem('currentUser');sessionStorage.removeItem('authToken');
                window.location.reload();
            }
        }
        return response;
    }

    async function loadSettingsFromServer(email) {
        try {
            const res = await apiFetch('/api/settings');
            const data = await res.json();
            if(res.ok){window.rfCalendar.set(data.academic_start_month,data.regular_fee_modes||{});const y=window.rfCalendar.startYear();if(sessionInput)sessionInput.value=y+'-'+(y+1);}
            if (data && data.email) {
                // Keep the locally saved logo if the server has no logo yet.
                // This prevents an empty settings response from erasing a logo already uploaded on this device.
                if (data.logo_img) localStorage.setItem(`logoImg_${email}`, data.logo_img);

                if (data.logo_settings) localStorage.setItem(`logoSettings_${email}`, data.logo_settings);
                else localStorage.removeItem(`logoSettings_${email}`);

                if (data.remove_logo_bg !== null && data.remove_logo_bg !== undefined) {
                    localStorage.setItem(`removeLogoBgBtn_${email}`, data.remove_logo_bg ? 'true' : 'false');
                } else {
                    localStorage.removeItem(`removeLogoBgBtn_${email}`);
                }

                if (data.school_name) localStorage.setItem(`instName_${email}`, data.school_name);
                else localStorage.removeItem(`instName_${email}`);

                if (data.school_tagline) localStorage.setItem(`instTagline_${email}`, data.school_tagline);
                else localStorage.removeItem(`instTagline_${email}`);

                if (data.watermark_img) localStorage.setItem(`watermark_${email}`, data.watermark_img);
                else localStorage.removeItem(`watermark_${email}`);

                if (data.principal_sig_img) localStorage.setItem(`principalSig_${email}`, data.principal_sig_img);
                else localStorage.removeItem(`principalSig_${email}`);

                if (data.result_theme) localStorage.setItem(`resultTheme_${email}`, data.result_theme);
                else localStorage.removeItem(`resultTheme_${email}`);

                if (data.school_affiliation) localStorage.setItem(`instAffiliation_${email}`, data.school_affiliation);
                else localStorage.removeItem(`instAffiliation_${email}`);

                for(const [k,v] of [['instAddress',data.school_address],['instPhone',data.school_phone],['instContactEmail',data.school_contact_email]]){if(v)localStorage.setItem(k+'_'+email,v);else localStorage.removeItem(k+'_'+email);}
                if (data.school_board) localStorage.setItem(`boardSelect_${email}`, data.school_board);
                else localStorage.removeItem(`boardSelect_${email}`);
            }
        } catch(err) {
            console.error("Failed to load settings from server:", err);
        }
    }

    // Old email-only sessions are not trusted; require a fresh authenticated login.
    if (sessionStorage.getItem('currentUser') && !sessionStorage.getItem('authToken')) {
        sessionStorage.removeItem('currentUser');
    }
    // Restore the authenticated browser/app device on a fresh tab or app launch.
    if(localStorage.getItem(adminLogoutKey)){
        sessionStorage.removeItem('currentUser');sessionStorage.removeItem('authToken');
        fetch('/api/auth/logout',{method:'POST',cache:'no-store'}).catch(()=>{});
    }else if(!sessionStorage.getItem('authToken')){
        try{const restored=await resumeAdmin();if(!restored&&localStorage.getItem(deviceKey('rfLastDeviceRole'))==='admin')localStorage.removeItem(deviceKey('rfLastDeviceRole'));}catch(e){console.warn(e.message);if(window.rfSessionStartup?.active){window.rfSessionStartup.fail('Could not connect to your saved school session. Try again.');return;}}
    }else{
        resumeAdmin().catch(()=>{});
    }
    const renewAdmin=()=>{if(sessionStorage.getItem('currentUser'))resumeAdmin().catch(()=>{});};
    window.addEventListener('focus',renewAdmin);
    setInterval(renewAdmin,6*60*60*1000);
    const primaryLogo = document.querySelector('#resultCard .school-logo');
    let lX = 0, lY = 0, lScale = 1;
    // Check Auto-Login and Initialize Data
    const currentUser = sessionStorage.getItem('currentUser');
    const blockedMessage=sessionStorage.getItem('rfSchoolAccessMessage');if(!currentUser&&blockedMessage){sessionStorage.removeItem('rfSchoolAccessMessage');setTimeout(()=>alert(blockedMessage),0);}
    if(currentUser && authWrapper && mainAppWrapper) {
        await window.rfFeatureAccess?.refresh();
        await loadSettingsFromServer(currentUser);
        authWrapper.classList.add('hidden');
        mainAppWrapper.classList.remove('hidden');
        
        updateSchoolName();
        // Show and populate user profile widget
        const userProfileWidget = document.getElementById('userProfileWidget');
        const userEmailText = document.getElementById('userEmailText');
        const userAvatar = document.getElementById('userAvatar');
        if (userProfileWidget && userEmailText && currentUser) {
            userEmailText.textContent = currentUser;
            if(userAvatar) {
                userAvatar.textContent = currentUser.charAt(0).toUpperCase();
            }
            userProfileWidget.classList.remove('hidden');
        }
        window.rfSessionStartup?.finish();
        
        // Settings and calendar were loaded before exposing the workspace.
        if(typeof applySavedSettingsToUI==='function')applySavedSettingsToUI(currentUser);
        
        schoolState.init().then(()=>{
            renderDbTable();
            refreshSavedAdmitCards();
            refreshAdmitClassOptions();
        }).catch(err=>alert('Could not load school records. '+err.message));
        // Fetch students from backend
        fetchRoster()
            .then(data => {
                if (typeof ensureAllStudentsAdmitCardNumbers === 'function') {
                    ensureAllStudentsAdmitCardNumbers(currentDbState, currentUser !== 'demo@school.com');
                }
                if (typeof ensureClassFeesOnStudents === 'function') {
                    ensureClassFeesOnStudents(currentDbState);
                }
                if(typeof renderDbTable === 'function') renderDbTable();
                if (typeof refreshAdmitClassOptions === 'function') refreshAdmitClassOptions();
            })
            .catch(err => console.error("Failed to load students:", err));
    }

    if(!currentUser)window.rfSessionStartup?.finish();

    // Sign Up Logic
    if(signUpForm) {
        signUpForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const email = document.getElementById('signupEmail').value.toLowerCase().trim();
            const pass = document.getElementById('signupPassword').value;
            const confirmPass = document.getElementById('signupConfirmPassword').value;
            const inviteCode = document.getElementById('signupInviteCode').value.trim();

            if(pass !== confirmPass) {
                alert('Passwords do not match!');
                return;
            }

            try {
                const res = await fetch('/api/auth/signup', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, pass, inviteCode })
                });
                const data = await res.json();
                
                if (res.ok) {
                    alert('Account created successfully! Please login.');
                    signUpForm.reset();
                    hideAllAuthViews();
                    loginView.classList.remove('hidden');
                } else {
                    alert(data.error || 'Signup failed. Please try again.');
                }
            } catch (err) {
                console.error(err);
                alert('Failed to connect to the backend server.');
            }
        });
    }

    // Login Logic
    if(loginForm) {
        const temporaryFields=document.getElementById('adminTemporaryPasswordFields'),newField=document.getElementById('adminNewPassword'),confirmField=document.getElementById('adminConfirmPassword'),emailField=document.getElementById('loginEmail'),passwordField=document.getElementById('loginPassword'),loginSubmit=loginForm.querySelector('button[type=submit]');
        let changingTemporaryPassword=false,loginPending=false;
        function temporaryMode(active){
            changingTemporaryPassword=active;
            temporaryFields.classList.toggle('hidden',!active);
            for(const field of [newField,confirmField]){field.disabled=!active;field.required=active;field.value='';}
            emailField.readOnly=active;passwordField.readOnly=active;passwordField.type='password';
            loginSubmit.textContent=active?'Set password & sign in':'Login →';
            if(active)newField.focus();
        }
        document.getElementById('adminCancelPasswordChange').onclick=()=>{if(loginPending)return;temporaryMode(false);passwordField.value='';passwordField.focus();};
        for(const button of [showSignUpBtn,showForgotBtn])button?.addEventListener('click',()=>{if(changingTemporaryPassword){temporaryMode(false);passwordField.value='';}});
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if(loginPending)return;
            const email = document.getElementById('loginEmail').value.toLowerCase().trim();
            const pass = document.getElementById('loginPassword').value;
            if(changingTemporaryPassword&&(newField.value!==confirmField.value||newField.value.length<8||newField.value===pass)){alert('Choose a different password of at least 8 characters and confirm it.');return;}
            loginPending=true;loginSubmit.disabled=true;
            try {
                const res = await fetch('/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, pass, ...(changingTemporaryPassword?{newPassword:newField.value}:{}) })
                });
                const data = await res.json().catch(() => ({}));

                if(res.ok&&data.mustChange===true){
                    temporaryMode(true);return;
                }
                if(res.ok&&data.platformOwner===true&&data.redirect==='/platform-control'){
                    sessionStorage.removeItem('currentUser');sessionStorage.removeItem('authToken');localStorage.removeItem(adminLogoutKey);localStorage.setItem(deviceKey('rfLastDeviceRole'),'owner');loginForm.reset();location.replace('/platform-control');return;
                }
                if (res.ok && data.email && data.token) {
                    localStorage.removeItem(adminLogoutKey);
                    localStorage.setItem(deviceKey('rfLastDeviceRole'),'admin');
                    sessionStorage.setItem('currentUser', data.email);
                    sessionStorage.setItem('authToken', data.token);
                    loginForm.reset();
                    window.location.reload();
                } else {
                    if(changingTemporaryPassword&&(res.status===401||res.status===409)){temporaryMode(false);passwordField.value='';}
                    alert(data.error || (res.status >= 500
                        ? 'Server/database error. Please try again in a moment.'
                        : 'Invalid email address or password!'));
                }
            } catch (err) {
                console.error('Login request failed:', err);
                alert('Cannot reach the login server. Check your internet connection and try again.');
            } finally {loginPending=false;loginSubmit.disabled=false;}
        });

        // Demo Login Button Handler
        const demoLoginBtn = document.getElementById('demoLoginBtn');
        if (demoLoginBtn) {
            demoLoginBtn.addEventListener('click', () => {
                if(loginPending)return;temporaryMode(false);
                document.getElementById('loginEmail').value = 'demo@school.com';
                document.getElementById('loginPassword').value = 'demo';
                // Trigger form submission
                loginForm.dispatchEvent(new Event('submit'));
            });
        }
    }

    // Toggle Password Visibility (Eye buttons)
    document.querySelectorAll('.toggle-password-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = btn.previousElementSibling;
            const icon = btn.querySelector('i');
            btn.setAttribute('aria-label', input.type === 'password' ? 'Hide password' : 'Show password');
            if (input.type === 'password') {
                input.type = 'text';
                icon.classList.remove('ph-eye');
                icon.classList.add('ph-eye-slash');
            } else {
                input.type = 'password';
                icon.classList.remove('ph-eye-slash');
                icon.classList.add('ph-eye');
            }
        });
    });

    // Forgot Password Logic
    if(forgotPasswordForm) {
        forgotPasswordForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const email = document.getElementById('forgotEmail').value.toLowerCase().trim();
            
            const submitBtn = forgotPasswordForm.querySelector('button[type="submit"]');
            const originalText = submitBtn.textContent;
            submitBtn.textContent = 'Sending...';
            submitBtn.disabled = true;

            const requestController = new AbortController();
            const requestTimeout = setTimeout(() => requestController.abort(), 30000);
            try {
                const res = await fetch('/api/auth/forgot-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email }),
                    signal: requestController.signal
                });
                const data = await res.json();
                
                if (res.ok) {
                    alert('✅ ' + data.message);
                    forgotPasswordForm.reset();
                    hideAllAuthViews();
                    loginView.classList.remove('hidden');
                } else {
                    alert('❌ ' + (data.error || 'Failed to send reset email. Please try again.'));
                }
            } catch (err) {
                console.error(err);
                alert(err.name === 'AbortError'
                    ? 'Password reset request timed out. Please check Render logs and SMTP settings, then try again.'
                    : 'Failed to connect to the backend server.');
            } finally {
                clearTimeout(requestTimeout);
                submitBtn.textContent = originalText;
                submitBtn.disabled = false;
            }
        });
    }

    // On a new browser the device-session check may take a moment. Do not
    // enable native form submission or Demo until all handlers are attached.
    document.querySelectorAll('[data-rf-auth-init]').forEach(button=>{button.disabled=false;});
    const authConnecting=document.getElementById('rfAuthConnecting');if(authConnecting)authConnecting.hidden=true;

    // Logout Logic
    if(logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            const currentUser = sessionStorage.getItem('currentUser');
            
            try { await window.rfStudents.flush(); } catch { if(!confirm('Some changes are unsaved. Log out anyway?')) return; }
            localStorage.setItem(adminLogoutKey,'1');
            if(localStorage.getItem(deviceKey('rfLastDeviceRole'))==='admin')localStorage.removeItem(deviceKey('rfLastDeviceRole'));
            try{await fetch('/api/auth/logout',{method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+(sessionStorage.getItem('authToken')||'')}});}catch{}
            sessionStorage.removeItem('currentUser');
            sessionStorage.removeItem('authToken');
            // Reload to clear state and show login screen
            window.location.reload();
        });
    }

    // Existing App Initialization
    const subjectsContainer = document.getElementById('subjectsContainer');
    const addSubBtn = document.getElementById('addSubBtn');
    const resultForm = document.getElementById('resultForm');
    const printBtn = document.getElementById('printBtn');
    const resultCard = document.getElementById('resultCard');

    // Tab Switching Logic
    const tabGenerateBtn = document.getElementById('tabGenerateBtn');
    const tabManageBtn = document.getElementById('tabManageBtn');
    const tabSavedBtn = document.getElementById('tabSavedBtn');
    const generateView = document.getElementById('generateView');
    const manageView = document.getElementById('manageView');
    const savedView = document.getElementById('savedView');

    function setActiveSidebarNav(activeId) {
        document.getElementById('schoolNoticeView')?.classList.toggle('hidden',activeId!=='navNoticeBoardBtn');
        if(activeId!=='navNoticeBoardBtn')window.closeSchoolNotices?.();
        document.getElementById('rfAccountSettings')?.classList.toggle('hidden', activeId !== 'userProfileWidget');
        document.getElementById('staffMarksView')?.classList.toggle('hidden',activeId!=='navStaffMarksBtn');
        if(activeId!=='navStaffMarksBtn')window.closeStaffMarks?.();
        const resultActive=['tabGenerateBtn','navStaffMarksBtn'].includes(activeId);
        document.getElementById('navResultSectionBtn')?.classList.toggle('account-active',resultActive);
        if(resultActive){document.getElementById('resultSubnav').hidden=false;document.getElementById('navResultSectionBtn').setAttribute('aria-expanded','true');}
        const studentActive=['tabManageBtn','navStudentAttendanceBtn'].includes(activeId);
        document.getElementById('navStudentSectionBtn')?.classList.toggle('account-active',studentActive);
        if(studentActive){document.getElementById('studentSubnav').hidden=false;document.getElementById('navStudentSectionBtn').setAttribute('aria-expanded','true');}
        document.getElementById('studentAttendanceView')?.classList.toggle('hidden',activeId!=='navStudentAttendanceBtn');
        if(activeId!=='navStudentAttendanceBtn')window.closeStudentAttendance?.();
        document.getElementById('driverLocationView')?.classList.toggle('hidden',activeId!=='navDriverLocationBtn');
        if(activeId!=='navDriverLocationBtn')window.closeDriverLocation?.();
        const staffActive=['navDriverLocationBtn','navStaffRulesBtn','navStaffAttendanceBtn','navStaffDatabaseBtn','navStaffReportsBtn','navClassHomeworkBtn'].includes(activeId);
        if(!staffActive||activeId==='navDriverLocationBtn'){document.getElementById('staffAttendanceView')?.classList.add('hidden');window.closeStaffAttendance?.();}
        document.getElementById('navStaffSectionBtn')?.classList.toggle('account-active',staffActive);
        if(staffActive){document.getElementById('staffSubnav').hidden=false;document.getElementById('navStaffSectionBtn').setAttribute('aria-expanded','true');}
        if (activeId !== 'navShowActivityHistoryBtn') document.getElementById('activityHistoryView')?.classList.add('hidden');
        if (['navShowFeeManagerBtn','navLastYearDueBtn','navFamilyFeeBtn','navShowTransportBtn','navShowUniformBtn','navShowExamBtn','navShowMaterialBtn'].includes(activeId)) document.getElementById('feeLedgerView')?.classList.add('hidden');
        document.getElementById('moneyReportView')?.classList.toggle('hidden', activeId !== 'navShowReportBtn');
        document.getElementById('profitLossView')?.classList.toggle('hidden', activeId !== 'navShowProfitLossBtn');
        const accountActive = ['navShowReportBtn','navShowProfitLossBtn'].includes(activeId);
        document.getElementById('navAccountSectionBtn')?.classList.toggle('account-active', accountActive);
        if(accountActive) {
            document.getElementById('accountSubnav').hidden=false;
            document.getElementById('navAccountSectionBtn').setAttribute('aria-expanded','true');
        }
        const feeActive = ['navShowFeeManagerBtn','navLastYearDueBtn','navFamilyFeeBtn','navShowTransportBtn','navShowUniformBtn','navShowExamBtn','navShowMaterialBtn'].includes(activeId);
        document.getElementById('navFeeSectionBtn')?.classList.toggle('account-active', feeActive);
        if(feeActive) {
            document.getElementById('feeSubnav').hidden=false;
            document.getElementById('navFeeSectionBtn').setAttribute('aria-expanded','true');
        }
        ['userProfileWidget','navNoticeBoardBtn','navStaffRulesBtn','navStaffDatabaseBtn','navDriverLocationBtn','navStaffAttendanceBtn','navStaffReportsBtn','navClassHomeworkBtn', 'navStudentAttendanceBtn', 'tabManageBtn', 'tabGenerateBtn', 'navStaffMarksBtn', 'navShowAdmitCardBtn', 'navShowFeeManagerBtn', 'navLastYearDueBtn','navFamilyFeeBtn', 'navShowTransportBtn', 'navShowUniformBtn', 'navShowExamBtn', 'navShowMaterialBtn', 'navShowReportBtn', 'navShowProfitLossBtn', 'navShowSavedResultsBtn', 'navShowSavedAdmitsBtn', 'navShowActivityHistoryBtn'].forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            const isActive = id === activeId;
            if (isActive) el.setAttribute('aria-current', 'page');
            else el.removeAttribute('aria-current');
            el.classList.toggle('active-nav', isActive);
            el.classList.toggle('btn-primary', isActive);
            el.classList.toggle('btn-secondary', !isActive);
        });
    }

    if(tabGenerateBtn && tabManageBtn && tabSavedBtn) {
        function resetTabs() {
            generateView.classList.add('hidden');
            manageView.classList.add('hidden');
            savedView.classList.add('hidden');
            document.getElementById('admitCardView')?.classList.add('hidden');
            document.getElementById('savedAdmitView')?.classList.add('hidden');
            document.getElementById('feeManagerView')?.classList.add('hidden');
            document.getElementById('activityHistoryView')?.classList.add('hidden');
            setActiveSidebarNav('');
            
            // Hide result card and bulk print container when switching tabs
            const resultCardElem = document.getElementById('resultCard');
            const bulkContainerElem = document.getElementById('bulkPrintContainer');
            if (resultCardElem) { resultCardElem.classList.add('hidden'); resultCardElem.style.setProperty('display', 'none', 'important'); }
            if (bulkContainerElem) bulkContainerElem.innerHTML = '';
            
            // Reset layout
            const appContainer = document.querySelector('#mainAppWrapper .app-container');
            if (appContainer) appContainer.classList.remove('has-results');
        }

        document.getElementById('navNoticeBoardBtn')?.addEventListener('click',()=>{resetTabs();for(const id of ['feeLedgerView','transportRegisterView','extraFeeView'])document.getElementById(id)?.classList.add('hidden');setActiveSidebarNav('navNoticeBoardBtn');window.openSchoolNotices?.(apiFetch);window.scrollTo(0,0);});
        document.getElementById('navDriverLocationBtn')?.addEventListener('click',()=>{resetTabs();for(const id of ['feeLedgerView','transportRegisterView','extraFeeView'])document.getElementById(id)?.classList.add('hidden');setActiveSidebarNav('navDriverLocationBtn');window.openDriverLocation?.(apiFetch);window.scrollTo(0,0);});
        for(const [id,mode] of [['navStaffRulesBtn','rules'],['navStaffDatabaseBtn','database'],['navStaffAttendanceBtn','attendance'],['navStaffReportsBtn','reports'],['navClassHomeworkBtn','homework']]) document.getElementById(id)?.addEventListener('click',()=>{const view=document.getElementById('staffAttendanceView');if(!view.classList.contains('hidden')){setActiveSidebarNav(id);window.switchStaffSection(mode);}else{resetTabs();document.getElementById('feeLedgerView')?.classList.add('hidden');document.getElementById('transportRegisterView')?.classList.add('hidden');document.getElementById('extraFeeView')?.classList.add('hidden');view.classList.remove('hidden');setActiveSidebarNav(id);window.openStaffAttendance(apiFetch,mode);}window.scrollTo(0,0);});
        tabGenerateBtn.addEventListener('click', () => {
            resetTabs();
            generateView.classList.remove('hidden');
            setActiveSidebarNav('tabGenerateBtn');
        });
        document.getElementById('navStaffMarksBtn')?.addEventListener('click',()=>{
            resetTabs();for(const id of ['feeLedgerView','transportRegisterView','extraFeeView'])document.getElementById(id)?.classList.add('hidden');setActiveSidebarNav('navStaffMarksBtn');window.openStaffMarks?.(apiFetch,fetchRoster);window.scrollTo(0,0);
        });
        tabManageBtn.addEventListener('click', () => {
            resetTabs();
            manageView.classList.remove('hidden');
            setActiveSidebarNav('tabManageBtn');
            renderDbTable();fetchRoster().then(()=>{if(!manageView.classList.contains('hidden'))renderDbTable();}).catch(()=>{});
        });
        document.getElementById('navStudentAttendanceBtn')?.addEventListener('click', () => {
            resetTabs();
            setActiveSidebarNav('navStudentAttendanceBtn');
            window.openStudentAttendance?.(apiFetch);
            window.scrollTo(0,0);
        });
        let previousSettingsTab = tabManageBtn;
        document.getElementById('userProfileWidget')?.addEventListener('click', () => {
            if (!sessionStorage.getItem('authToken')) return;
            const current = document.querySelector('#portalNav [aria-current="page"]');
            if (current && current.id !== 'userProfileWidget') previousSettingsTab = current;
            resetTabs();
            setActiveSidebarNav('userProfileWidget');
            if (document.getElementById('mainAppWrapper').classList.contains('drawer-open')) document.getElementById('closeNav')?.click();
            window.loadSchoolProfile?.();
            window.scrollTo(0,0);
        });
        document.getElementById('rfAccountSettingsClose')?.addEventListener('click', () => {
            if (document.documentElement.classList.contains('rf-android-app')) window.RFAndroidBack?.();
            else previousSettingsTab.click();
        });
        let previousTab = tabManageBtn;
        const reportBtn = document.getElementById('navShowReportBtn');
        reportBtn?.addEventListener('click', () => {
            const current = document.querySelector('.sidebar-item.active-nav');
            if (current && current !== reportBtn) previousTab = current;
            resetTabs();
            setActiveSidebarNav(reportBtn.id);
            window.openMoneyReport(apiFetch, normalizeClassValue);
            window.scrollTo(0, 0);
        });
        for(const [buttonId,subnavId] of [['navResultSectionBtn','resultSubnav'],['navStudentSectionBtn','studentSubnav'],['navAccountSectionBtn','accountSubnav'],['navFeeSectionBtn','feeSubnav'],['navStaffSectionBtn','staffSubnav']]){
            const button=document.getElementById(buttonId);
            button?.addEventListener('click',event=>{
                if(['navStudentSectionBtn','navResultSectionBtn'].includes(buttonId))event.stopPropagation(); // Keep the mobile drawer open while expanding Students.
                const subnav=document.getElementById(subnavId);
                subnav.hidden=!subnav.hidden;
                button.setAttribute('aria-expanded',String(!subnav.hidden));
            });
        }
        document.getElementById('navShowProfitLossBtn')?.addEventListener('click', () => {
            resetTabs();
            setActiveSidebarNav('navShowProfitLossBtn');
            window.openProfitLoss(apiFetch);
            window.scrollTo(0, 0);
        });
        document.getElementById('reportBack')?.addEventListener('click', () => {
            if (!window.backMoneyReportFolder?.()) previousTab.click();
        });

        function showSavedResultsView() {
            resetTabs();
            savedView.classList.remove('hidden');
            activeSavedTermKey = null; renderSavedTermFolders();
            document.getElementById('savedAdmitView')?.classList.add('hidden');
            tabSavedBtn.classList.replace('btn-secondary', 'btn-primary');
            const selectClassBulk = document.getElementById('selectClassBulk');
            if (selectClassBulk) {
                selectClassBulk.value = "";
                selectClassBulk.dispatchEvent(new Event('change'));
            }
        }
    }

    // Saved Bulk Admit Cards: account-scoped local archive grouped into Exam/Session -> Class -> Students.
    let activeSavedAdmitFolderKey = null;
    let activeSavedAdmitClassKey = null;
    const normalizeFolderPart = value => String(value || '')
        .trim()
        .replace(/[.\-_/]+/g, ' ')
        .replace(/\s+/g, ' ')
        .toUpperCase();
    const savedAdmitKey = () => 'resultForgeSavedAdmitCards_' + (sessionStorage.getItem('currentUser') || 'default');
    const savedAdmitFolderKey = record => [
        normalizeFolderPart(record.examName || 'Exam'),
        normalizeFolderPart(record.session || '')
    ].join('||');
    const savedAdmitFolderLabel = record => [
        String(record.examName || 'Exam').trim() || 'Exam',
        String(record.session || '').trim()
    ].filter(Boolean).join(' · ');
    const savedAdmitClassKey = record => {
        if (typeof normalizeAdmitClass === 'function') return normalizeAdmitClass(record.className || '');
        return normalizeFolderPart(record.className || '');
    };
    // Document IDs change on regeneration. Match the same logical admit
    // card by pupil, class, exam and session, not by file/record ID alone.
    function sameAdmitCardIdentity(a,b) {
        if(!a||!b||savedAdmitFolderKey(a)!==savedAdmitFolderKey(b)||savedAdmitClassKey(a)!==savedAdmitClassKey(b))return false;
        if(a.studentId&&b.studentId)return String(a.studentId)===String(b.studentId);
        const number=value=>String(value||'').trim().replace(/\s+/g,'').toUpperCase();
        if(!number(a.admitCardNo)||number(a.admitCardNo)!==number(b.admitCardNo))return false;
        // Legacy cards without a pupil ID can only match by admission number
        // when their recorded names do not contradict each other.
        for(const key of ['name','fatherName']){
            const left=String(a[key]||'').trim().replace(/\s+/g,' ').toUpperCase(),right=String(b[key]||'').trim().replace(/\s+/g,' ').toUpperCase();
            if(left&&right&&left!==right)return false;
        }
        return true;
    }
    const resolveAdmitFatherName = record => {
        if (record && String(record.fatherName || '').trim()) return String(record.fatherName).trim();
        const match = String(record?.html || '').match(/Father's Name<\/td><td>([^<]*)<\/td>/i);
        if (match && match[1] && match[1].trim() !== '—') return match[1].trim();
        const dbMatch = (typeof getDb === 'function' ? getDb() : []).find(s =>
            String(s.studentName || '').trim().toUpperCase() === String(record?.name || '').trim().toUpperCase() &&
            savedAdmitClassKey({ className: s.classSection }) === savedAdmitClassKey(record)
        );
        return String(dbMatch?.fatherName || '').trim();
    };
    function readSavedAdmits() {
        try { const value = JSON.parse(schoolState.getItem(savedAdmitKey()) || '[]'); return Array.isArray(value) ? value : []; }
        catch (_) { return []; }
    }
    function openSavedAdmitFolder(key, label) {
        activeSavedAdmitFolderKey = key;
        activeSavedAdmitClassKey = null;
        const examTitle = document.getElementById('savedAdmitExamTitle');
        if (examTitle) examTitle.textContent = label;
        const nameFilter = document.getElementById('savedAdmitNameFilter');
        const fatherFilter = document.getElementById('savedAdmitFatherFilter');
        if (nameFilter) nameFilter.value = '';
        if (fatherFilter) fatherFilter.value = '';
        refreshSavedAdmitCards();
    }
    function openSavedAdmitClassFolder(classKey, classLabel) {
        activeSavedAdmitClassKey = classKey;
        const examTitle = document.getElementById('savedAdmitExamTitle')?.textContent || '';
        const detailTitle = document.getElementById('savedAdmitDetailTitle');
        if (detailTitle) detailTitle.textContent = [examTitle, classLabel].filter(Boolean).join(' · ');
        const nameFilter = document.getElementById('savedAdmitNameFilter');
        const fatherFilter = document.getElementById('savedAdmitFatherFilter');
        if (nameFilter) nameFilter.value = '';
        if (fatherFilter) fatherFilter.value = '';
        refreshSavedAdmitCards();
    }
    function refreshSavedAdmitCards() {
        const folderView = document.getElementById('savedAdmitFolders');
        const grid = document.getElementById('savedAdmitFolderGrid');
        const classFoldersView = document.getElementById('savedAdmitClassFolders');
        const classGrid = document.getElementById('savedAdmitClassFolderGrid');
        const detailHeader = document.getElementById('savedAdmitDetailHeader');
        const detailPanel = document.getElementById('savedAdmitDetailPanel');
        const list = document.getElementById('savedAdmitList');
        if (!list) return;

        const allRecords = readSavedAdmits();
        if (grid && folderView && detailPanel) {
            const groups = new Map();
            allRecords.forEach(record => {
                const key = savedAdmitFolderKey(record);
                if (!groups.has(key)) {
                    groups.set(key, {
                        key,
                        exam: String(record.examName || 'Exam').trim() || 'Exam',
                        session: String(record.session || '').trim(),
                        label: savedAdmitFolderLabel(record),
                        count: 0
                    });
                }
                groups.get(key).count++;
            });
            grid.innerHTML = '';
            [...groups.values()].sort((a,b) => a.label.localeCompare(b.label, undefined, {numeric:true,sensitivity:'base'})).forEach(folder => {
                const button = document.createElement('button');
                button.type = 'button'; button.className = 'option-card';
                button.style.cssText = 'text-align:left;cursor:pointer;border:1px solid var(--border-light);padding:20px;display:flex;flex-direction:column;gap:8px;';
                const icon = document.createElement('span'); icon.innerHTML = '<i class="ph ph-folder-open" style="font-size:30px;color:var(--primary-color);"></i>';
                const title = document.createElement('strong'); title.textContent = folder.exam;
                const session = document.createElement('span'); session.style.cssText='font-size:13px;color:var(--text-muted);'; session.textContent = folder.session ? 'Session: ' + folder.session : 'Session not specified';
                const count = document.createElement('span'); count.style.cssText='font-size:13px;color:var(--text-muted);'; count.textContent = folder.count + ' saved admit card(s)';
                button.append(icon, title, session, count);
                button.addEventListener('click', () => openSavedAdmitFolder(folder.key, folder.label));
                grid.appendChild(button);
            });
            if (!groups.size) grid.innerHTML = '<p style="color:var(--text-muted);">No saved admit cards yet. Generate and save an admit card to create an exam folder.</p>';
            if (activeSavedAdmitFolderKey && !groups.has(activeSavedAdmitFolderKey)) {
                activeSavedAdmitFolderKey = null;
                activeSavedAdmitClassKey = null;
            }
            const showingExam = !!activeSavedAdmitFolderKey;
            const examRecords = showingExam ? allRecords.filter(r => savedAdmitFolderKey(r) === activeSavedAdmitFolderKey) : [];

            if (showingExam && classGrid && classFoldersView) {
                const classOrder = ['PG','LKG','UKG','1ST','2ND','3RD','4TH','5TH','6TH','7TH','8TH','9TH','10TH'];
                const classGroups = new Map();
                examRecords.forEach(record => {
                    const clsKey = savedAdmitClassKey(record) || 'UNASSIGNED';
                    const clsLabel = clsKey === 'LKG' ? 'NURSERY / LKG' : (clsKey || 'Unassigned');
                    if (!classGroups.has(clsKey)) {
                        classGroups.set(clsKey, { key: clsKey, label: clsLabel, count: 0 });
                    }
                    classGroups.get(clsKey).count++;
                });
                classGrid.innerHTML = '';
                [...classGroups.values()].sort((a,b) => {
                    const ai = classOrder.indexOf(a.key), bi = classOrder.indexOf(b.key);
                    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
                    return a.label.localeCompare(b.label, undefined, {numeric:true,sensitivity:'base'});
                }).forEach(clsFolder => {
                    const button = document.createElement('button');
                    button.type = 'button'; button.className = 'option-card';
                    button.style.cssText = 'text-align:left;cursor:pointer;border:1px solid var(--border-light);padding:18px;display:flex;flex-direction:column;gap:8px;';
                    const icon = document.createElement('span'); icon.innerHTML = '<i class="ph ph-graduation-cap" style="font-size:28px;color:var(--primary);"></i>';
                    const title = document.createElement('strong'); title.textContent = 'Class: ' + clsFolder.label;
                    const count = document.createElement('span'); count.style.cssText='font-size:13px;color:var(--text-muted);'; count.textContent = clsFolder.count + ' student admit card(s)';
                    button.append(icon, title, count);
                    button.addEventListener('click', () => openSavedAdmitClassFolder(clsFolder.key, clsFolder.label));
                    classGrid.appendChild(button);
                });
                if (activeSavedAdmitClassKey && !classGroups.has(activeSavedAdmitClassKey)) {
                    activeSavedAdmitClassKey = null;
                }
            }

            const showingClassDetail = showingExam && !!activeSavedAdmitClassKey;
            folderView.classList.toggle('hidden', showingExam);
            classFoldersView?.classList.toggle('hidden', !showingExam || showingClassDetail);
            detailHeader?.classList.toggle('hidden', !showingClassDetail);
            detailPanel.classList.toggle('hidden', !showingClassDetail);
            if (!showingClassDetail) {
                const appContainer = document.querySelector('#mainAppWrapper .app-container');
                if (appContainer) appContainer.classList.remove('has-results');
                return;
            }
        }

        const records = allRecords.filter(r =>
            (!activeSavedAdmitFolderKey || savedAdmitFolderKey(r) === activeSavedAdmitFolderKey) &&
            (!activeSavedAdmitClassKey || savedAdmitClassKey(r) === activeSavedAdmitClassKey)
        );
        const nameQuery = (document.getElementById('savedAdmitNameFilter')?.value || '').trim().toLowerCase();
        const fatherQuery = (document.getElementById('savedAdmitFatherFilter')?.value || '').trim().toLowerCase();
        const filtered = records.filter(r => {
            const father = resolveAdmitFatherName(r);
            return (!nameQuery || String(r.name || '').toLowerCase().includes(nameQuery)) &&
                   (!fatherQuery || father.toLowerCase().includes(fatherQuery));
        });
        const count = document.getElementById('savedAdmitCount');
        if (count) count.textContent = filtered.length + ' saved admit card(s)';
        list.innerHTML = '';
        if (!filtered.length) { list.innerHTML = '<p style="color:var(--text-muted);">No saved admit cards match your search.</p>'; return; }
        filtered.sort((a,b) => String(a.name || '').localeCompare(String(b.name || '')));
        filtered.forEach(record => {
            const father = resolveAdmitFatherName(record);
            const card=document.createElement('div');
            card.style.cssText='border:1px solid var(--border-light);border-radius:12px;padding:14px;background:var(--surface-color,white);';
            const title=document.createElement('strong'); title.textContent=record.name || 'Unnamed Student';
            const meta=document.createElement('p'); meta.style.cssText='font-size:13px;color:var(--text-muted);margin:7px 0 12px;line-height:1.45;';
            meta.textContent = [
                'Father: ' + (father || '—'),
                record.className || 'No class',
                record.admitCardNo ? 'Admit No: ' + record.admitCardNo : ''
            ].filter(Boolean).join(' · ');
            const actions=document.createElement('div'); actions.style.cssText='display:flex;gap:8px;';
            const print=document.createElement('button'); print.type='button'; print.className='btn-primary'; print.textContent='Print'; print.onclick=()=>printSavedAdmitRecords([record]);
            const del=document.createElement('button'); del.type='button'; del.className='btn-secondary'; del.textContent='Delete'; del.onclick=()=>{ schoolState.setItem(savedAdmitKey(),JSON.stringify(readSavedAdmits().filter(x=>x.id!==record.id))); refreshSavedAdmitCards(); };
            actions.append(print,del); card.append(title,meta,actions); list.appendChild(card);
        });
    }
    document.getElementById('backToSavedAdmitFoldersBtn')?.addEventListener('click', () => {
        activeSavedAdmitFolderKey = null;
        activeSavedAdmitClassKey = null;
        refreshSavedAdmitCards();
    });
    document.getElementById('backToSavedAdmitClassesBtn')?.addEventListener('click', () => {
        activeSavedAdmitClassKey = null;
        refreshSavedAdmitCards();
    });
    function printSavedAdmitRecords(records) {
        if (!records.length) { alert('No saved admit cards to print.'); return; }
        const popup=window.open('','_blank','width=900,height=1100');
        if (!popup) { alert('Please allow pop-ups to print saved admit cards.'); return; }
        const bodies=records.map(r => { const match=String(r.html || '').match(/<body[^>]*>([\s\S]*?)<\/body>/i); return match ? match[1].replace(/<script>[\s\S]*?<\/script>/gi,'') : ''; }).join('<div style="page-break-after:always"></div>');
        const styles=records.map(r => { const match=String(r.html || '').match(/<style>([\s\S]*?)<\/style>/i); return match ? match[1].replace(/@page\s*\{[^}]*\}/gi,'') : ''; }).join('');
        // Setting @page margin to 0 hides browser-added print header/footer (date/time, title, URL).
        const noHeaderFooterStyle = '@page{size:A4;margin:0 !important;}@media print{html,body{margin:0 !important;padding:10mm !important;}}body{margin:0;padding:10mm;}';
        popup.document.write('<!doctype html><html><head><meta charset="utf-8"><title>&nbsp;</title><style>'+styles+noHeaderFooterStyle+'</style></head><body>'+bodies+'</body></html>');
        popup.document.close(); popup.focus(); popup.print();
    }
    document.getElementById('savedAdmitNameFilter')?.addEventListener('input', refreshSavedAdmitCards);
    document.getElementById('savedAdmitFatherFilter')?.addEventListener('input', refreshSavedAdmitCards);
    document.getElementById('printSavedAdmitsBtn')?.addEventListener('click', () => {
        const nameQuery=(document.getElementById('savedAdmitNameFilter')?.value || '').trim().toLowerCase();
        const fatherQuery=(document.getElementById('savedAdmitFatherFilter')?.value || '').trim().toLowerCase();
        const records=readSavedAdmits().filter(r =>
            (!activeSavedAdmitFolderKey || savedAdmitFolderKey(r)===activeSavedAdmitFolderKey) &&
            (!activeSavedAdmitClassKey || savedAdmitClassKey(r)===activeSavedAdmitClassKey) &&
            (!nameQuery || String(r.name || '').toLowerCase().includes(nameQuery)) &&
            (!fatherQuery || resolveAdmitFatherName(r).toLowerCase().includes(fatherQuery))
        );
        printSavedAdmitRecords(records);
    });
    document.getElementById('deleteSavedAdmitsBtn')?.addEventListener('click', () => {
        const msg = activeSavedAdmitClassKey
            ? 'Delete all saved admit cards in this class folder?'
            : (activeSavedAdmitFolderKey ? 'Delete all saved admit cards in this exam folder?' : 'Delete all saved admit cards for this account?');
        if (confirm(msg)) {
            if (activeSavedAdmitFolderKey && activeSavedAdmitClassKey) {
                const remaining = readSavedAdmits().filter(r => !(savedAdmitFolderKey(r) === activeSavedAdmitFolderKey && savedAdmitClassKey(r) === activeSavedAdmitClassKey));
                schoolState.setItem(savedAdmitKey(), JSON.stringify(remaining));
                activeSavedAdmitClassKey = null;
            } else if (activeSavedAdmitFolderKey) {
                const remaining = readSavedAdmits().filter(r => savedAdmitFolderKey(r) !== activeSavedAdmitFolderKey);
                schoolState.setItem(savedAdmitKey(), JSON.stringify(remaining));
                activeSavedAdmitFolderKey = null;
            } else {
                schoolState.removeItem(savedAdmitKey());
            }
            refreshSavedAdmitCards();
        }
    });
    const savedMenuTrigger=document.getElementById('tabSavedBtn');
    const savedMenu=document.getElementById('navSavedMenu');
    const savedDropdown=document.getElementById('navSavedDropdown');
    savedMenuTrigger?.addEventListener('click', event => {
        event.preventDefault();
        const open=savedMenu?.classList.contains('hidden');
        savedMenu?.classList.toggle('hidden',!open);
        savedMenuTrigger.setAttribute('aria-expanded',String(!!open));
    });
    document.getElementById('navShowSavedResultsBtn')?.addEventListener('click', () => {
        savedMenu?.classList.add('hidden'); savedMenuTrigger?.setAttribute('aria-expanded','false');
        document.getElementById('generateView')?.classList.add('hidden');
        document.getElementById('manageView')?.classList.add('hidden');
        document.getElementById('admitCardView')?.classList.add('hidden');
        document.getElementById('savedAdmitView')?.classList.add('hidden');
        document.getElementById('feeManagerView')?.classList.add('hidden');
        document.getElementById('savedView')?.classList.remove('hidden');
        const resultCardElem = document.getElementById('resultCard');
        if (resultCardElem) { resultCardElem.classList.add('hidden'); resultCardElem.style.setProperty('display', 'none', 'important'); }
        const appContainer = document.querySelector('#mainAppWrapper .app-container');
        if (appContainer) appContainer.classList.remove('has-results');
        activeSavedTermKey = null; renderSavedTermFolders();
        setActiveSidebarNav('navShowSavedResultsBtn');
        const classSelect=document.getElementById('selectClassBulk');
        if(classSelect){classSelect.value='';classSelect.dispatchEvent(new Event('change'));}
    });
    document.getElementById('navShowSavedAdmitsBtn')?.addEventListener('click', () => {
        savedMenu?.classList.add('hidden'); savedMenuTrigger?.setAttribute('aria-expanded','false');
        document.getElementById('generateView')?.classList.add('hidden');
        document.getElementById('manageView')?.classList.add('hidden');
        document.getElementById('admitCardView')?.classList.add('hidden');
        document.getElementById('savedView')?.classList.add('hidden');
        document.getElementById('feeManagerView')?.classList.add('hidden');
        document.getElementById('savedAdmitView')?.classList.remove('hidden');
        const resultCardElem = document.getElementById('resultCard');
        if (resultCardElem) { resultCardElem.classList.add('hidden'); resultCardElem.style.setProperty('display', 'none', 'important'); }
        const bulkContainerElem = document.getElementById('bulkPrintContainer');
        if (bulkContainerElem) bulkContainerElem.innerHTML = '';
        const appContainer = document.querySelector('#mainAppWrapper .app-container');
        if (appContainer) appContainer.classList.remove('has-results');
        activeSavedAdmitFolderKey = null;
        activeSavedAdmitClassKey = null;
        setActiveSidebarNav('navShowSavedAdmitsBtn');
        refreshSavedAdmitCards();
    });
    document.addEventListener('click', event => {
        if (savedDropdown && !savedDropdown.contains(event.target)) {
            savedMenu?.classList.add('hidden'); savedMenuTrigger?.setAttribute('aria-expanded','false');
        }
    });

    // --- Server Settings Sync ---
    let saveTimeout = null, settingsWrite=Promise.resolve();
    function triggerServerSave() {
        if (saveTimeout) clearTimeout(saveTimeout);
        saveTimeout = setTimeout(()=>{saveTimeout=null;saveSettingsToServer();}, 1000);
    }

    function saveSettingsToServer(){settingsWrite=settingsWrite.catch(()=>{}).then(writeSettingsToServer);return settingsWrite;}
    window.flushInstitutionSettings=async()=>{if(saveTimeout){clearTimeout(saveTimeout);saveTimeout=null;await saveSettingsToServer();}else await settingsWrite;};
    async function writeSettingsToServer() {
        const currentUser = sessionStorage.getItem('currentUser');
        if (!currentUser) return;

        const logoImg = localStorage.getItem(`logoImg_${currentUser}`) || null;
        const logoSettings = localStorage.getItem(`logoSettings_${currentUser}`) || null;
        const removeLogoBg = localStorage.getItem(`removeLogoBgBtn_${currentUser}`) === 'true';
        const instName = document.getElementById('instName')?.value || '';
        const instTagline = document.getElementById('instTagline')?.value || '';
        const instAffiliation = document.getElementById('instAffiliation')?.value || '';
        const boardSelect = document.getElementById('boardSelect')?.value || '';
        const resultTheme = document.getElementById('themeSelect')?.value || '';
        const watermark = localStorage.getItem(`watermark_${currentUser}`) || null;
        const principalSigImg = localStorage.getItem(`principalSig_${currentUser}`) || null;

        try {
            await apiFetch('/api/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: currentUser,
                    logo_img: logoImg,
                    watermark_img: watermark,
                    principal_sig_img: principalSigImg,
                    logo_settings: logoSettings,
                    school_name: instName,
                    school_tagline: instTagline,
                    school_affiliation: instAffiliation,
                    school_board: boardSelect,
                    result_theme: resultTheme,
                    remove_logo_bg: removeLogoBg
                })
            });
        } catch (err) {
            console.error("Failed to save settings to server:", err);
        }
    }

    // --- Interactive Drag & Drop Logo Logic ---
    const uploadLogo = document.getElementById('uploadLogo');

    // Always apply the saved account logo to the actual card being displayed/printed.
    // Cards are cloned for bulk results, so each clone must receive the saved logo too.
    function applySchoolLogoToCard(cardNode) {
        if (!cardNode) return;
        const activeUser = sessionStorage.getItem('currentUser');
        if (!activeUser) return;
        const savedLogo = localStorage.getItem(`logoImg_${activeUser}`);
        const removeBg = localStorage.getItem(`removeLogoBgBtn_${activeUser}`) === 'true';
        const logo = cardNode.querySelector('.school-logo');
        if (logo) {
            if (savedLogo) {
                logo.src = savedLogo;
                logo.style.display = 'block';
                logo.style.visibility = 'visible';
                logo.style.opacity = '1';
                logo.style.mixBlendMode = removeBg ? 'multiply' : 'normal';
            } else {
                logo.src = '';
                logo.style.display = 'none';
            }
        }
        const savedSig = localStorage.getItem(`principalSig_${activeUser}`);
        const sigImg = cardNode.querySelector('.principal-signature');
        if (sigImg) {
            if (savedSig) {
                sigImg.src = savedSig;
                sigImg.style.display = 'block';
                sigImg.style.mixBlendMode = 'multiply';
            } else {
                sigImg.src = '';
                sigImg.style.display = 'none';
            }
        }
    }

    let isDragging = false, startMouseX = 0, startMouseY = 0, startX = 0, startY = 0;

    function saveLogoSettings() {
        const settings = { scale: lScale, x: lX, y: lY };
        localStorage.setItem(`logoSettings_${sessionStorage.getItem('currentUser')}`, JSON.stringify(settings));
        triggerServerSave();
    }

    function applyTransform() {
        if(primaryLogo) {
            primaryLogo.style.transform = `translate(${lX}px, ${lY}px) scale(${lScale})`;
        }
    }

    if(primaryLogo) {
        primaryLogo.addEventListener('mousedown', (e) => {
            isDragging = true;
            startMouseX = e.clientX;
            startMouseY = e.clientY;
            startX = lX;
            startY = lY;
            primaryLogo.style.cursor = 'grabbing';
            e.preventDefault(); // prevent native image drag
        });

        document.addEventListener('mousemove', (e) => {
            if(!isDragging) return;
            lX = startX + (e.clientX - startMouseX);
            lY = startY + (e.clientY - startMouseY);
            applyTransform();
        });

        document.addEventListener('mouseup', () => {
            if(isDragging) {
                isDragging = false;
                primaryLogo.style.cursor = 'grab';
                saveLogoSettings();
            }
        });

        primaryLogo.addEventListener('wheel', (e) => {
            e.preventDefault();
            if(e.deltaY < 0) {
                lScale += 0.05;
            } else {
                lScale -= 0.05;
            }
            if(lScale < 0.2) lScale = 0.2;
            if(lScale > 5) lScale = 5;
            applyTransform();
            saveLogoSettings();
        }, { passive: false });
    }

    function autoRemoveImageBackground(img, { maxDim = 600, isSignature = false } = {}) {
        const scale = Math.min(maxDim / Math.max(img.width, 1), maxDim / Math.max(img.height, 1), 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const data = imgData.data;

        const colorDist = (r1, g1, b1, r2, g2, b2) =>
            Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);

        if (isSignature) {
            // Keep already-transparent signatures; otherwise estimate the paper
            // locally so white, tinted and unevenly lit paper becomes transparent.
            let transparent = 0;
            for (let i = 3; i < data.length; i += 4) if (data[i] < 20) transparent++;
            if (transparent / (w * h) < 0.05) {
                const light = new Float32Array(w * h);
                for (let i = 0; i < light.length; i++) {
                    const j = i * 4;
                    light[i] = 0.299 * data[j] + 0.587 * data[j+1] + 0.114 * data[j+2];
                }
                // Morphological closing (maximum then minimum) estimates the
                // local paper brightness while ignoring narrow dark ink strokes.
                const radius = Math.max(3, Math.min(24, Math.round(Math.max(w,h)/18)));
                const filter = (src, horizontal, maximum) => {
                    const out = new Float32Array(src.length);
                    const bound = horizontal ? w : h;
                    const step = horizontal ? 1 : w;
                    for (let y=0; y<h; y++) for(let x=0; x<w; x++) {
                        const i = y*w+x, coord = horizontal ? x : y;
                        let v = src[i];
                        for(let k=Math.max(0,coord-radius); k<=Math.min(bound-1,coord+radius); k++) {
                            const sample = src[i+(k-coord)*step];
                            v = maximum ? Math.max(v,sample) : Math.min(v,sample);
                        }
                        out[i] = v;
                    }
                    return out;
                };
                const bg = filter(filter(filter(filter(light,true,true),false,true),true,false),false,false);
                for(let i=0; i<light.length; i++) {
                    const j = 4*i;
                    const contrast = (bg[i]-light[i])/Math.max(bg[i],40);
                    const coverage = Math.max(0,Math.min(1,(contrast-0.055)/0.20));
                    data[j+3] = Math.round(data[j+3]*coverage);
                }
            }
            // Blank or unreadable images must not replace the saved signature.
            let ink = false;
            for(let i=3;i<data.length;i+=4) if(data[i]>32) { ink=true; break; }
            if(!ink) throw new Error('No visible signature found.');
        } else {
            // Skip if border already has substantial transparency.
            let transparentBorder = 0, totalBorder = 0;
            for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 40))) {
                totalBorder += 2;
                if (data[(x) * 4 + 3] < 200) transparentBorder++;
                if (data[((h - 1) * w + x) * 4 + 3] < 200) transparentBorder++;
            }
            if (transparentBorder / Math.max(1, totalBorder) < 0.25) {
                // Sample 4 corners to find the solid background color.
                const corners = [
                    [0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]
                ].map(([cx, cy]) => {
                    const idx = (cy * w + cx) * 4;
                    return [data[idx], data[idx + 1], data[idx + 2]];
                });
                const avgR = Math.round(corners.reduce((s, c) => s + c[0], 0) / 4);
                const avgG = Math.round(corners.reduce((s, c) => s + c[1], 0) / 4);
                const avgB = Math.round(corners.reduce((s, c) => s + c[2], 0) / 4);
                const allMatch = corners.every(c => colorDist(c[0], c[1], c[2], avgR, avgG, avgB) < 42);
                const bgLum = 0.299 * avgR + 0.587 * avgG + 0.114 * avgB;

                if (allMatch || bgLum > 220) {
                    const hardTol = bgLum > 220 ? 38 : 32;
                    const softTol = hardTol + 28;
                    const visited = new Uint8Array(w * h);
                    const queue = new Int32Array(w * h);
                    let head = 0, tail = 0;

                    const tryEnqueue = (x, y) => {
                        const pos = y * w + x;
                        if (visited[pos]) return;
                        const idx = pos * 4;
                        if (data[idx + 3] < 10) { visited[pos] = 1; queue[tail++] = pos; return; }
                        const dist = colorDist(data[idx], data[idx + 1], data[idx + 2], avgR, avgG, avgB);
                        if (dist <= softTol) {
                            visited[pos] = 1;
                            if (dist <= hardTol) {
                                data[idx + 3] = 0;
                                queue[tail++] = pos;
                            } else {
                                // Soft feather on boundary pixels without flooding inside the logo.
                                const alphaFactor = (dist - hardTol) / (softTol - hardTol);
                                data[idx + 3] = Math.round(data[idx + 3] * alphaFactor);
                            }
                        }
                    };

                    for (let x = 0; x < w; x++) { tryEnqueue(x, 0); tryEnqueue(x, h - 1); }
                    for (let y = 1; y < h - 1; y++) { tryEnqueue(0, y); tryEnqueue(w - 1, y); }

                    while (head < tail) {
                        const pos = queue[head++];
                        const x = pos % w;
                        const y = (pos - x) / w;
                        if (x > 0) tryEnqueue(x - 1, y);
                        if (x < w - 1) tryEnqueue(x + 1, y);
                        if (y > 0) tryEnqueue(x, y - 1);
                        if (y < h - 1) tryEnqueue(x, y + 1);
                    }
                }
            }
        }

        ctx.putImageData(imgData, 0, 0);

        // Trim transparent whitespace so logo/signature sits cleanly without floating gap.
        let minX = w, minY = h, maxX = 0, maxY = 0, hasOpaque = false;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                if (data[(y * w + x) * 4 + 3] > 16) {
                    hasOpaque = true;
                    if (x < minX) minX = x;
                    if (y < minY) minY = y;
                    if (x > maxX) maxX = x;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (hasOpaque && (minX > 2 || minY > 2 || maxX < w - 3 || maxY < h - 3)) {
            const pad = 4;
            const cx = Math.max(0, minX - pad);
            const cy = Math.max(0, minY - pad);
            const cw = Math.min(w - cx, (maxX - minX + 1) + pad * 2);
            const ch = Math.min(h - cy, (maxY - minY + 1) + pad * 2);
            const trimCanvas = document.createElement('canvas');
            trimCanvas.width = cw;
            trimCanvas.height = ch;
            trimCanvas.getContext('2d').drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
            return trimCanvas.toDataURL('image/png');
        }
        return canvas.toDataURL('image/png');
    }

    if (uploadLogo) {
        uploadLogo.addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            if (!file.type.startsWith('image/')) {
                alert('Please select a valid image file (PNG, JPG, WebP, etc.).');
                uploadLogo.value = '';
                return;
            }

            const reader = new FileReader();
            reader.onload = function(event) {
                const imageData = event.target.result;
                const testImage = new Image();
                testImage.onload = () => {
                    let finalLogoData = imageData;
                    try {
                        finalLogoData = autoRemoveImageBackground(testImage, { maxDim: 600, isSignature: false });
                    } catch (_) {}

                    document.querySelectorAll('.school-logo').forEach(img => {
                        img.src = finalLogoData;
                        img.style.display = 'block';
                        img.style.visibility = 'visible';
                    });
                    const activeUser = sessionStorage.getItem('currentUser');
                    if (activeUser) {
                        localStorage.setItem(`logoImg_${activeUser}`, finalLogoData);
                        // Save immediately so the logo survives refresh, logout and another device.
                        saveSettingsToServer();
                    }
                };
                testImage.onerror = () => {
                    alert('Logo image could not be opened. Please try another PNG or JPG file.');
                    uploadLogo.value = '';
                };
                testImage.src = imageData;
            };
            reader.onerror = () => {
                alert('Could not read the selected logo file. Please try again.');
                uploadLogo.value = '';
            };
            reader.readAsDataURL(file);
        });
    }

    const logoImg = document.querySelector('.school-logo');
    
    const removeLogoBtn = document.getElementById('removeLogoBtn');
    if(removeLogoBtn) {
        removeLogoBtn.addEventListener('click', () => {
            document.querySelectorAll('.school-logo').forEach(l => {
                l.src = '';
                l.style.display = 'none';
                l.style.mixBlendMode = 'normal';
            });
            if (uploadLogo) uploadLogo.value = '';
            const removeLogoBgBtn = document.getElementById('removeLogoBgBtn');
            if (removeLogoBgBtn) removeLogoBgBtn.checked = false;
            
            const currentUser = sessionStorage.getItem('currentUser');
            if(currentUser) {
                localStorage.removeItem(`logoImg_${currentUser}`);
                localStorage.removeItem(`removeLogoBgBtn_${currentUser}`);
                triggerServerSave();
            }
        });
    }
    
    const removeLogoBgBtn = document.getElementById('removeLogoBgBtn');
    if(removeLogoBgBtn) {
        removeLogoBgBtn.addEventListener('change', (e) => {
            const currentUser = sessionStorage.getItem('currentUser');
            document.querySelectorAll('.school-logo').forEach(l => {
                l.style.mixBlendMode = e.target.checked ? 'multiply' : 'normal';
            });
            if (currentUser) {
                if (e.target.checked) localStorage.setItem(`removeLogoBgBtn_${currentUser}`, 'true');
                else localStorage.removeItem(`removeLogoBgBtn_${currentUser}`);
                triggerServerSave();
            }
        });
    }

    const uploadPrincipalSig = document.getElementById('uploadPrincipalSig');
    const removePrincipalSigBtn = document.getElementById('removePrincipalSigBtn');
    if (uploadPrincipalSig) {
        uploadPrincipalSig.addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            if (!file.type.startsWith('image/')) {
                alert('Please select a valid image file for Principal Signature.');
                uploadPrincipalSig.value = '';
                return;
            }
            const reader = new FileReader();
            reader.onload = (event) => {
                const img = new Image();
                img.onload = () => {
                    let finalSig;
                    try {
                        finalSig = autoRemoveImageBackground(img, { maxDim: 420, isSignature: true });
                    } catch (_) {
                        alert('Could not detect a clear signature. Use a sharp photo of dark ink on light paper.');
                        uploadPrincipalSig.value = '';
                        return;
                    }
                    document.querySelectorAll('.principal-signature').forEach(el => {
                        el.src = finalSig;
                        el.style.display = 'block';
                        el.style.mixBlendMode = 'multiply';
                    });
                    const activeUser = sessionStorage.getItem('currentUser');
                    if (activeUser) {
                        localStorage.setItem(`principalSig_${activeUser}`, finalSig);
                        saveSettingsToServer();
                    }
                };
                img.src = event.target.result;
            };
            reader.readAsDataURL(file);
        });
    }
    if (removePrincipalSigBtn) {
        removePrincipalSigBtn.addEventListener('click', () => {
            document.querySelectorAll('.principal-signature').forEach(el => {
                el.src = '';
                el.style.display = 'none';
            });
            if (uploadPrincipalSig) uploadPrincipalSig.value = '';
            const currentUser = sessionStorage.getItem('currentUser');
            if (currentUser) {
                localStorage.removeItem(`principalSig_${currentUser}`);
                saveSettingsToServer();
            }
        });
    }
    


    // Load Saved Logo Data on Boot
    function updateSchoolName() {
        const name = localStorage.getItem('instName_' + currentUser)?.trim() || 'School workspace';
        const label = document.getElementById('schoolName');
        label.textContent = name;
        label.title = name;
    }

    function updateDocumentAddress(){const value=localStorage.getItem('instAddress_'+currentUser)||'';const el=document.getElementById('dispSchoolAddress');if(el){el.textContent=value;el.style.display=value?'block':'none';}}
    window.applySchoolProfile=profile=>{
        if(!currentUser)return;
        for(const [key,field] of [['instName','school_name'],['instTagline','school_tagline'],['instAffiliation','school_affiliation'],['boardSelect','school_board'],['instAddress','school_address'],['instPhone','school_phone'],['instContactEmail','school_contact_email']]){
            const v=profile[field]||'';localStorage.setItem(key+'_'+currentUser,v);
            const el=document.getElementById(key);if(el)el.value=v;
        }
        updateSchoolName();updateDocumentAddress();
        document.getElementById('dispInstName').textContent=profile.school_name||'YOUR SCHOOL NAME';
        document.getElementById('dispInstTagline').textContent=profile.school_tagline||'';
        const affiliation=document.getElementById('dispAffiliation');affiliation.textContent=profile.school_affiliation?'Affiliation No - '+profile.school_affiliation:'';affiliation.style.display=profile.school_affiliation?'block':'none';
        const board=document.getElementById('dispBoard');board.textContent=profile.school_board&&profile.school_board!=='none'?profile.school_board:'';board.style.display=board.textContent?'block':'none';
    };
    function applySavedSettingsToUI(currentUser) {
        updateSchoolName();updateDocumentAddress();
        if (currentUser) {
            const savedImg = localStorage.getItem(`logoImg_${currentUser}`);
            if (savedImg) {
                document.querySelectorAll('.school-logo').forEach(img => {
                    img.src = savedImg;
                    img.style.display = 'block';
                    img.style.visibility = 'visible';
                });
            }
            applySchoolLogoToCard(document.getElementById('resultCard'));
            const savedSettings = localStorage.getItem(`logoSettings_${currentUser}`);
            if (savedSettings) {
                let s={};try{s=JSON.parse(savedSettings)||{};}catch{console.warn("Invalid logo position. Using defaults.");}
                lScale = s.scale || 1;
                lX = s.x || 0;
                lY = s.y || 0;
                applyTransform();
            }
            
            const removeBg = localStorage.getItem(`removeLogoBgBtn_${currentUser}`);
            if (removeBg === 'true') {
                const removeLogoBgBtn = document.getElementById('removeLogoBgBtn');
                if(removeLogoBgBtn) removeLogoBgBtn.checked = true;
                document.querySelectorAll('.school-logo').forEach(l => { l.style.mixBlendMode = 'multiply'; });
            }

            const savedPrincipalSig = localStorage.getItem(`principalSig_${currentUser}`);
            document.querySelectorAll('.principal-signature').forEach(el => {
                if (savedPrincipalSig) {
                    el.src = savedPrincipalSig;
                    el.style.display = 'block';
                    el.style.mixBlendMode = 'multiply';
                } else {
                    el.src = '';
                    el.style.display = 'none';
                }
            });
            
            // Load School Details
            const instName = document.getElementById('instName');
            const instTagline = document.getElementById('instTagline');
            if (instName) {
                const savedName = localStorage.getItem(`instName_${currentUser}`);
                if(savedName) {
                    instName.value = savedName;
                    instName.dispatchEvent(new Event('input'));
                }
            }
            if (instTagline) {
                const savedTag = localStorage.getItem(`instTagline_${currentUser}`);
                if(savedTag) {
                    instTagline.value = savedTag;
                    instTagline.dispatchEvent(new Event('input'));
                }
            }
            
            // Load Watermark
            const watermarkEl = document.querySelector('.watermark');
            const savedWatermark = localStorage.getItem(`watermark_${currentUser}`);
            if(savedWatermark && watermarkEl) {
                watermarkEl.style.backgroundImage = `url('${savedWatermark}')`;
            }
            
            // Load Theme
            const savedTheme = localStorage.getItem(`resultTheme_${currentUser}`);
            const resultCard = document.querySelector('.result-card');
            const themeSelect = document.getElementById('themeSelect');
            if(savedTheme && resultCard && themeSelect) {
                themeSelect.value = savedTheme;
                resultCard.className = `result-card ${savedTheme}`;
            }
            
            // Load Affiliation & Board
            const instAffiliation = document.getElementById('instAffiliation');
            const boardSelect = document.getElementById('boardSelect');
            if (instAffiliation) {
                const savedAff = localStorage.getItem(`instAffiliation_${currentUser}`);
                if(savedAff) {
                    instAffiliation.value = savedAff;
                    instAffiliation.dispatchEvent(new Event('input'));
                }
            }
            if (boardSelect) {
                const savedBoard = localStorage.getItem(`boardSelect_${currentUser}`);
                if(savedBoard) {
                    boardSelect.value = savedBoard;
                    boardSelect.dispatchEvent(new Event('change'));
                }
            }
        }
    }
    
    // Listeners for Text persistence, Theme, and Watermark
    setTimeout(() => {
        const currentUser = sessionStorage.getItem('currentUser');
        if(!currentUser) return;
        
        const instName = document.getElementById('instName');
        const instTagline = document.getElementById('instTagline');
        if(instName) instName.addEventListener('input', (e) => {
            localStorage.setItem(`instName_${currentUser}`, e.target.value);
            updateSchoolName();
            document.querySelectorAll('#dispInstName').forEach(disp => {
                disp.textContent = e.target.value || 'YOUR SCHOOL NAME';
            });
            triggerServerSave();
        });
        
        if(instTagline) instTagline.addEventListener('input', (e) => {
            localStorage.setItem(`instTagline_${currentUser}`, e.target.value);
            document.querySelectorAll('#dispInstTagline').forEach(disp => {
                disp.textContent = e.target.value || 'A SCHOOL OF EXCELLENCE';
            });
            triggerServerSave();
        });
        
        const instAffiliation = document.getElementById('instAffiliation');
        if(instAffiliation) instAffiliation.addEventListener('input', (e) => {
            localStorage.setItem(`instAffiliation_${currentUser}`, e.target.value);
            document.querySelectorAll('#dispAffiliation').forEach(disp => {
                if(e.target.value.trim() !== '') {
                    disp.textContent = 'Affiliation No - ' + e.target.value;
                    disp.style.display = 'block';
                } else {
                    disp.style.display = 'none';
                }
            });
            triggerServerSave();
        });
        
        const boardSelect = document.getElementById('boardSelect');
        if(boardSelect) boardSelect.addEventListener('change', (e) => {
            localStorage.setItem(`boardSelect_${currentUser}`, e.target.value);
            document.querySelectorAll('#dispBoard').forEach(disp => {
                if(e.target.value !== 'none') {
                    disp.textContent = e.target.value;
                    disp.style.display = 'block';
                } else {
                    disp.style.display = 'none';
                }
            });
            triggerServerSave();
        });
        
        const themeSelect = document.getElementById('themeSelect');
        if(themeSelect) {
            themeSelect.addEventListener('change', (e) => {
                const val = e.target.value;
                document.querySelectorAll('.result-card').forEach(card => {
                    card.classList.remove('theme-pink', 'theme-blue', 'theme-green');
                    card.classList.add(val);
                });
                localStorage.setItem(`resultTheme_${currentUser}`, val);
                triggerServerSave();
            });
        }
        
        const uploadWatermark = document.getElementById('uploadWatermark');
        const removeWatermarkBtn = document.getElementById('removeWatermarkBtn');
        
        if (uploadWatermark) {
            uploadWatermark.addEventListener('change', (e) => {
                const file = e.target.files[0];
                if(file) {
                    const reader = new FileReader();
                    reader.onload = function(event) {
                        document.querySelectorAll('.watermark').forEach(w => {
                            w.style.backgroundImage = `url('${event.target.result}')`;
                        });
                        localStorage.setItem(`watermark_${currentUser}`, event.target.result);
                        triggerServerSave();
                    };
                    reader.readAsDataURL(file);
                }
            });
        }
        
        if(removeWatermarkBtn) {
            removeWatermarkBtn.addEventListener('click', () => {
                document.querySelectorAll('.watermark').forEach(w => {
                    w.style.backgroundImage = 'none';
                });
                if(uploadWatermark) uploadWatermark.value = '';
                localStorage.removeItem(`watermark_${currentUser}`);
                triggerServerSave();
            });
        }
    }, 400);
    // ----------------------------------------

    // Database Logic (Backend API with Local State)
    function getDb() {
        return currentDbState;
    }
    
    async function saveDb(data,replaceRoster=false,appendStudents=null,expectedVersion=currentRosterVersion) {
        if(expectedVersion!==currentRosterVersion){alert('Student records changed while this edit was pending. Refresh the roster and retry; your changes were not saved.');return false;}
        if(rosterWritePending){alert('A student save is already running. Wait for it to finish and retry.');return false;}
        if(!currentRosterVersion){alert('Student records are still loading. Refresh the page and try again.');return false;}
        const version=currentRosterVersion;
        rosterWritePending=true;
        if (typeof ensureAllStudentsAdmitCardNumbers === 'function') {
            ensureAllStudentsAdmitCardNumbers(data, false);
        }
        if (typeof ensureClassFeesOnStudents === 'function'&&!window.rfFeatureAccess?.isLocked('regular_fee')) {
            ensureClassFeesOnStudents(data);
        }
        const previousState = currentDbState; // Save previous state for rollback
        currentDbState = data; // Optimistic update
        const currentUser = sessionStorage.getItem('currentUser');
        if(!currentUser){rosterWritePending=false;return;}
        
        // Sync to backend
        try {
            const res = await apiFetch('/api/students', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json',...requireRosterVersion(version) },
                body: JSON.stringify({ user_email: currentUser, students: appendStudents||data,replaceRoster,appendOnly:!!appendStudents })
            });
            if (!res.ok) {
                const errData = await res.json();
                currentDbState = previousState; // Rollback on error
                alert('⚠️ ' + (errData.error || 'Failed to save. Please try again.'));
                renderDbTable();
                return;
            }
            const saved=await res.json();
            data=acceptRoster(saved.students,saved.rosterVersion);
        } catch(err) {
            currentDbState = previousState;
            console.error("Failed to save backend data:", err);
            alert('Could not save student details. Refresh the page and try again.');
            return false;
        } finally {rosterWritePending=false;}
        // Dynamically update the current class list if one is selected
        const selectClassToGen = document.getElementById('selectClassToGenerate');
        if (selectClassToGen && selectClassToGen.value) {
            const cls = selectClassToGen.value;
            if (typeof currentClassList !== 'undefined') {
                const activeStudentId = currentClassList[currentStudentIndex]?.id;
                const historicalPupil=editingSavedResult&&data.find(s=>String(s.id)===String(activeStudentId)&&s.academicCompleted);
                currentClassList=historicalPupil?[historicalPupil]:activeResultRows(data,cls);
                currentClassList.sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '', undefined, { sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id)));
                if (activeStudentId !== undefined) {
                    const activeIndex = currentClassList.findIndex(student => String(student.id) === String(activeStudentId));
                    if (activeIndex !== -1) currentStudentIndex = activeIndex;
                }
                const totalElem = document.getElementById('totalStudentsNum');
                if (totalElem) totalElem.textContent = currentClassList.length;
                
                // Update dropdown from save
                const studentSelect = document.getElementById('selectStudentToGenerate');
                if (studentSelect) {
                    const currentIndex = String(currentStudentIndex);
                    studentSelect.innerHTML = '<option value="">-- Choose Student --</option>';
                    currentClassList.forEach((s, idx) => {
                        const opt = document.createElement('option');
                        opt.value = idx;
                        if (s.subjectsData) {
                            opt.textContent = `${idx + 1}. ${s.studentName} - \u2705 Done`;
                            opt.style.color = 'var(--text-main)';
                            opt.style.backgroundColor = 'var(--bg-input)';
                        } else {
                            opt.textContent = `${idx + 1}. ${s.studentName} - \u23F3 Pending`;
                            opt.style.color = 'var(--accent)';
                            opt.style.fontWeight = 'bold';
                            opt.style.backgroundColor = 'rgba(234, 88, 12, 0.05)';
                        }
                        studentSelect.appendChild(opt);
                    });
                    
                    if(currentIndex !== "") studentSelect.value = currentIndex;
                    
                    // Show search bar if there are students
                    const searchInput = document.getElementById('searchStudentInput');
                    if (searchInput) searchInput.style.display = 'block';
                }

                const searchInput = document.getElementById('searchStudentInput');
                if (searchInput) {
                    // Assign instead of addEventListener so repeated saves do not stack handlers.
                    searchInput.oninput = (e) => {
                        const term = e.target.value.toLowerCase();
                        const sSelect = document.getElementById('selectStudentToGenerate');
                        if (!sSelect) return;
                        
                        // Hide or show options based on term
                        Array.from(sSelect.options).forEach((opt, idx) => {
                            if (opt.value === "") return; // Skip placeholder
                            
                            const studentName = currentClassList[idx - 1].studentName.toLowerCase();
                            if (studentName.includes(term)) {
                                opt.style.display = '';
                            } else {
                                opt.style.display = 'none';
                            }
                        });
                    };
                }
                
                // Remove the redundant studentSelect lookup since it's already in scope if we want to use it
                // We'll handle setting the value inside the if(studentSelect) block above instead of here.
            }
        }
        return true;
    }

    // Add Student
    const addStudentForm = document.getElementById('addStudentForm');
    function validDateField(field){
        const date=field.value.trim().replace(/^(\d\d)[/. -](\d\d)[/. -](\d{4})$/, '$3-$2-$1');
        const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        return !date||(/^[1-9]\d{3}-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&date<=today);
    }
    addStudentForm.addEventListener('submit',e=>{
        const field=document.getElementById('dbDob'),old=currentDbState.find(s=>String(s.id)===String(editingStudentId.value));
        if(field.value!==old?.dob&&!validDateField(field)){
            e.preventDefault();e.stopImmediatePropagation();alert('Enter a valid date of birth, not a future date.');
        }
    },true);
    const editingStudentId = document.createElement('input');
    editingStudentId.type = 'hidden';
    editingStudentId.id = 'editingStudentId';
    addStudentForm?.appendChild(editingStudentId);
    const addStudentSubmit = addStudentForm?.querySelector('button[type="submit"]');
    const studentDialog = document.getElementById('studentDialog');
    const studentTitle = document.getElementById('studentFormTitle');
    const closeStudentForm = () => {
        if (!addStudentSubmit.disabled) studentDialog.close();
    };
    document.getElementById('closeStudentDialog').addEventListener('click', closeStudentForm);
    document.getElementById('cancelStudentEdit').addEventListener('click', closeStudentForm);
    studentDialog.addEventListener('cancel', event => {
        if (addStudentSubmit.disabled) event.preventDefault();
    });
    function studentDetailValue(student,field,aliases=[]){
        if(student[field]!==undefined&&student[field]!==null)return String(student[field]);
        const names=new Set(aliases.map(x=>x.toLowerCase().replace(/[^a-z0-9]/g,'')));
        for(const source of [student,student.extraDetails||{}])for(const [key,value] of Object.entries(source))
            if(names.has(key.toLowerCase().replace(/[^a-z0-9]/g,''))&&value!=null)return String(value);
        return '';
    }
    function setCategoryChoice(value=''){
        const field=document.getElementById('dbCategory');
        for(const option of [...field.options])if(option.dataset.existingCategory)option.remove();
        const matched=[...field.options].find(o=>o.value.toLowerCase()===String(value).trim().toLowerCase());
        if(matched){field.value=matched.value;return;}
        if(value){const option=new Option(String(value),String(value));option.dataset.existingCategory='yes';field.add(option);field.value=option.value;}
        else field.value='';
    }
    const readStudentContact=()=>({
        address:document.getElementById('dbAddress').value.trim(),
        mobileNumber:document.getElementById('dbMobileNumber').value.trim(),
        category:document.getElementById('dbCategory').value
    });
    const admissionDateInput=document.getElementById('dbAdmissionDate'),admissionMonthInput=document.getElementById('dbAdmissionMonth'),admissionPrecisionInput=document.getElementById('dbAdmissionPrecision');
    const admissionMode=()=>admissionPrecisionInput.value==='month'?'month':'day';
    const admissionValue=()=>admissionMode()==='month'?admissionMonthInput.value:admissionDateInput.value;
    const readAdmission=()=>({admissionDate:admissionValue()||null,admissionDatePrecision:admissionMode()});
    function updateAdmissionMode(transfer=false){const month=admissionMode()==='month';
        if(transfer){if(month&&admissionDateInput.value)admissionMonthInput.value=admissionDateInput.value.slice(0,7);
            else if(!month&&admissionDateInput.value.slice(0,7)!==admissionMonthInput.value)admissionDateInput.value='';}
        document.getElementById('dbAdmissionDateField').hidden=month;document.getElementById('dbAdmissionMonthField').hidden=!month;
        admissionDateInput.disabled=month;admissionMonthInput.disabled=!month;
        updateAdmissionDateRequired();
    }
    admissionPrecisionInput.addEventListener('change',()=>{updateAdmissionMode(true);syncTransportStart();});
    const admissionStatusInput=document.getElementById('dbAdmissionStatus');
    const updateAdmissionDateRequired=()=>{const existing=currentDbState.find(s=>String(s.id)===String(editingStudentId.value));const required=!!existing?.admissionDate||(admissionStatusInput.value==='new'&&(!existing||existing.admissionYearStart!==existing.academicYearStart));admissionDateInput.required=required&&admissionMode()==='day';admissionMonthInput.required=required&&admissionMode()==='month';};
    admissionStatusInput.addEventListener('change',updateAdmissionDateRequired);
    const transportStartField=document.getElementById('dbTransportStartField'),transportStartSelect=document.getElementById('dbTransportStartMonth');
    const selectedTransport=()=>addStudentForm.querySelector('[name=dbTransport]:checked')?.value==='yes';
    function syncTransportStart(reset=false){
        const existing=currentDbState.find(s=>String(s.id)===String(editingStudentId.value)),active=selectedTransport(),show=active&&!existing?.usesTransport&&!existing?.academicCompleted;
        transportStartField.hidden=!show;transportStartField.classList.toggle('hidden',!show);transportStartSelect.disabled=!show;transportStartSelect.required=show;
        const existingHint=document.getElementById('dbTransportStartExisting');existingHint.hidden=!(active&&existing?.usesTransport);existingHint.classList.toggle('hidden',existingHint.hidden);
        if(!show)return;
        const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        const year=existing?.academicYearStart??window.rfCalendar.startYear(date),floor=admissionValue().slice(0,7),old=reset?'':transportStartSelect.value;
        const months=window.rfCalendar.months(year).filter(m=>!floor||m>=floor);
        const signature=months.join(',');
        if(transportStartSelect.dataset.signature!==signature||reset){transportStartSelect.replaceChildren(new Option('Choose the first chargeable month',''),...months.map(m=>new Option(new Date(m+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}),m)));transportStartSelect.dataset.signature=signature;transportStartSelect.value=months.includes(old)?old:'';}
    }
    for(const radio of addStudentForm.querySelectorAll('[name=dbTransport]'))radio.addEventListener('change',()=>syncTransportStart(true));
    admissionDateInput.addEventListener('change',()=>syncTransportStart());admissionMonthInput.addEventListener('change',()=>syncTransportStart());
    const readTransportStart=()=>transportStartSelect.disabled?{}:{transportStartMonth:transportStartSelect.value};
    const updateAdmissionDateMax=()=>{admissionDateInput.max=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());admissionMonthInput.max=admissionDateInput.max.slice(0,7);};
    document.getElementById('newStudent').addEventListener('click', () => {
        updateAdmissionDateMax();
        addStudentForm.reset();
        setCategoryChoice();
        editingStudentId.value = '';
        updateAdmissionMode();
        syncTransportStart(true);
        document.getElementById('dbAdmissionStatus').disabled=false;
        updateAdmissionDateRequired();
        for(const radio of addStudentForm.querySelectorAll('[name=dbTransport]'))radio.required=true;
        if (filterClassDb.value !== 'ALL') document.getElementById('dbClass').value = filterClassDb.value;
        studentTitle.textContent = 'Add Student';
        addStudentSubmit.innerHTML = '<i class="ph ph-floppy-disk"></i> Save Student';
        studentDialog.showModal();
        document.getElementById('dbClass').focus();
    });

    if(addStudentForm) {
        addStudentForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (addStudentSubmit.disabled) return;
            addStudentSubmit.disabled = true;
            try {
                const currentUser = sessionStorage.getItem('currentUser');
                const editingId = editingStudentId.value;
                if (editingId) {
                    if (currentUser === 'demo@school.com') {
                        alert('Editing students is not available in the Demo account. Please Sign Up to manage student details.');
                        return;
                    }
                    const updatedDetails = {
                        ...readStudentContact(),
                        studentName: document.getElementById('dbStudentName').value.trim(),
                        classSection: document.getElementById('dbClass').value,
                        fatherName: document.getElementById('dbFatherName').value.trim(),
                        motherName: document.getElementById('dbMotherName').value.trim(),
                        dob: document.getElementById('dbDob').value.trim(),
                        panId: (document.getElementById('dbPanId').value || '').trim().toUpperCase(),
                        academicYearStart:currentDbState.find(x=>String(x.id)===String(editingId))?.academicYearStart,
                        usesTransport:addStudentForm.querySelector('[name=dbTransport]:checked')?addStudentForm.querySelector('[name=dbTransport]:checked').value==='yes':undefined,
                        ...readTransportStart(),
                        ...readAdmission(),
                        newAdmission:document.getElementById('dbAdmissionStatus').value==='new'
                    };
                    if(rosterWritePending){alert('A student save is already running. Retry when it finishes.');return;}
                    rosterWritePending=true;
                    try {
                        const response = await apiFetch('/api/students/' + encodeURIComponent(editingId), {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json',...requireRosterVersion(editingRosterVersion) },
                            body: JSON.stringify(updatedDetails)
                        });
                        const result = await response.json().catch(() => ({}));
                        if (!response.ok) throw new Error(result.error || 'Student details could not be updated.');
                        acceptRoster(result.students,result.rosterVersion);
                        studentDialog.close();
                        renderDbTable();
                        alert('Student details updated successfully.');
                    } catch (error) {
                        alert(error.message || 'Could not update student details. Please try again.');
                    } finally {rosterWritePending=false;}
                    return;
                }

                // Frontend demo account - max 10 students check
                if (currentUser === 'demo@school.com') {
                    const db = getDb();
                    if (db.length >= 10) {
                        alert('🚫 Demo account has reached the 10 student limit!\n\nYou cannot add or delete students once the limit is reached. Please Sign Up for unlimited students.');
                        return;
                    }
                }

                const student = {
                    id: crypto.randomUUID(),
                    ...readAdmission(),
                        newAdmission:document.getElementById('dbAdmissionStatus').value==='new',
                    usesTransport:addStudentForm.querySelector('[name=dbTransport]:checked')?.value==='yes',
                    ...readTransportStart(),
                    classSection: document.getElementById('dbClass').value,
                    studentName: document.getElementById('dbStudentName').value,
                    fatherName: document.getElementById('dbFatherName').value,
                    motherName: document.getElementById('dbMotherName').value,
                    ...readStudentContact(),
                    dob: document.getElementById('dbDob').value.trim(),
                    panId: (document.getElementById('dbPanId').value || '').trim().toUpperCase(),
                    studentPen: (document.getElementById('dbPanId').value || '').trim()
                };
                if(!await saveDb([...getDb(), student],false,[student]))return;
                renderDbTable();
                if (currentDbState.some(row=>String(row.id)===String(student.id))) {
                    studentDialog.close();
                    alert('✅ Student added to the database successfully!');
                }
            } finally {
                addStudentSubmit.disabled = false;
            }
        });
    }

    // Render DB Table
    const dbTableBody = document.getElementById('dbTableBody');
    const filterClassDb = document.getElementById('filterClassDb');
    
    const recordSearch = document.getElementById('recordSearch');
    const recordLimit = document.getElementById('recordLimit');
    const prevRecords = document.getElementById('prevRecords');
    const nextRecords = document.getElementById('nextRecords');
    let recordPage = 0;

    function resetRecordPage() {
        recordPage = 0;
        renderDbTable();
    }
    filterClassDb.addEventListener('change', resetRecordPage);
    recordSearch.addEventListener('input', resetRecordPage);
    recordLimit.addEventListener('change', resetRecordPage);
    for (const [button, step] of [[prevRecords, -1], [nextRecords, 1]]) {
        button.addEventListener('click', () => {
            recordPage += step;
            renderDbTable();
            document.querySelector('.records-panel').scrollIntoView({ block: 'start' });
        });
    }

    // Event delegation for delete buttons
    if (dbTableBody) {
        dbTableBody.addEventListener('click', async (e) => {
            const editBtn = e.target.closest('.edit-student-btn');
            if (editBtn) {
                const student = currentDbState.find(item => String(item.id) === String(editBtn.dataset.id));
                if (!student) {
                    alert('Student record not found. Please refresh and try again.');
                    return;
                }
                if (sessionStorage.getItem('currentUser') === 'demo@school.com') {
                    alert('Editing students is not available in the Demo account. Please Sign Up to manage student details.');
                    return;
                }
                document.getElementById('dbStudentName').value = student.studentName || '';
                document.getElementById('dbClass').value = normalizeClassValue(student.classSection);
                document.getElementById('dbFatherName').value = student.fatherName || '';
                document.getElementById('dbMotherName').value = student.motherName || '';
                document.getElementById('dbDob').value = student.dob || '';
                document.getElementById('dbAddress').value=student.address||'';
                document.getElementById('dbMobileNumber').value=studentDetailValue(student,'mobileNumber',['mobile','mobileNo','phone','phoneNumber','contactNumber','parentMobileNumber','mobileNumber']);
                setCategoryChoice(studentDetailValue(student,'category',['category','casteCategory','socialCategory']));
                document.getElementById('dbPanId').value = student.panId || student.studentPen || '';
                for(const radio of addStudentForm.querySelectorAll('[name=dbTransport]')){radio.required=false;radio.checked=student.usesTransport===true?radio.value==='yes':student.usesTransport===false?radio.value==='no':false;}
                updateAdmissionDateMax();
                admissionPrecisionInput.value=student.admissionDatePrecision==='month'?'month':'day';
                admissionDateInput.value=student.admissionDatePrecision==='month'?'':student.admissionDate||'';
                admissionMonthInput.value=student.admissionDate?.slice(0,7)||'';
                const admission=document.getElementById('dbAdmissionStatus');
                admission.value=student.admissionYearStart!=null&&student.admissionYearStart===student.academicYearStart?'new':'continuing';
                admission.disabled=!!student.academicCompleted||(student.admissionYearStart!=null&&student.admissionYearStart<student.academicYearStart);
                editingStudentId.value = String(student.id);
                updateAdmissionMode();
                syncTransportStart(true);
                editingRosterVersion=currentRosterVersion;
                updateAdmissionDateRequired();
                if (addStudentSubmit) addStudentSubmit.innerHTML = '<i class="ph ph-floppy-disk"></i> Update Student';
                studentTitle.textContent = 'Edit Student';
                studentDialog.showModal();
                document.getElementById('dbStudentName')?.focus();
                return;
            }

            const deleteBtn = e.target.closest('.delete-btn');
            if (deleteBtn) {
                const id = deleteBtn.getAttribute('data-id');
                // Demo account: delete always blocked
                const currentUser = sessionStorage.getItem('currentUser');
                if (currentUser === 'demo@school.com') {
                    alert('🚫 Deleting students is not allowed in the Demo account.\n\nPlease Sign Up to create your own account with full control!');
                    return;
                }
                const deleteVersion=currentRosterVersion;
                if(confirm("Are you sure you want to delete this student? This cannot be undone.")) {
                    if(rosterWritePending){alert('A student save is already running. Retry when it finishes.');return;}
                    rosterWritePending=true;
                    try {
                        const response = await apiFetch(`/api/students/${encodeURIComponent(id)}`, {
                            method: 'DELETE',headers:requireRosterVersion(deleteVersion)
                        });
                        const result = await response.json().catch(() => ({}));
                        if (!response.ok) {
                            alert('⚠️ ' + (result.error || 'Student could not be deleted. Please try again.'));
                            return;
                        }

                        acceptRoster(result.students,result.rosterVersion);
                        renderDbTable();

                        const classSelect = document.getElementById('selectClassToGenerate');
                        if (classSelect && classSelect.value) {
                            classSelect.dispatchEvent(new Event('change'));
                        }
                        alert('✅ Student deleted successfully!');
                    } catch (error) {
                        console.error('Student delete failed:', error);
                        alert('⚠️ Could not connect to the server. Student was not deleted. Please try again.');
                    } finally {rosterWritePending=false;}
                }
            }
        });
    }

    // Delete ALL students button
    const deleteAllStudentsBtn = document.getElementById('deleteAllStudentsBtn');
    if (deleteAllStudentsBtn) {
        deleteAllStudentsBtn.addEventListener('click', async () => {
            const db = getDb();
            if (!db.length) { alert('The database is already empty!'); return; }
            // Demo account: delete all always blocked
            const currentUser = sessionStorage.getItem('currentUser');
            if (currentUser === 'demo@school.com') {
                alert('🚫 Deleting students is not allowed in the Demo account.\n\nPlease Sign Up to create your own account with full control!');
                return;
            }
            if (confirm(`⚠️ Are you sure you want to delete ALL ${db.length} students?\nThis action cannot be undone!`)) {
                if(!await saveDb([],true))return;
                renderDbTable();
                alert('✅ All students deleted!');
            }
        });
    }

    // Delete ALL saved results button (clears subjectsData from all students)
    const deleteAllResultsBtn = document.getElementById('deleteAllResultsBtn');
    if (deleteAllResultsBtn) {
        deleteAllResultsBtn.addEventListener('click', async () => {
            const db = getDb();
            const doneCount = db.reduce((n,s)=>n+getStudentAllResults(s).length,0);
            if (!doneCount) { alert('No saved results found!'); return; }
            if (confirm(`⚠️ Are you sure you want to delete ALL ${doneCount} saved results?\nStudents will remain in the database — only results will be cleared.`)) {
                const cleaned = db.map(s => {
                    const copy = { ...s };
                    delete copy.subjectsData;
                    delete copy.grandTotal;
                    delete copy.maxTotalMarks;
                    delete copy.percentage;
                    delete copy.overallGrade;
                    delete copy.cgpa;
                    delete copy.resultStatus;
                    delete copy.autoRemark;
                    delete copy.examName;
                    delete copy.termName;
                    delete copy.minMarksVal;
                    delete copy.reopenDate;
                    delete copy.coScholasticData;
                    delete copy.savedResults;
                    return copy;
                });
                if(!await saveDb(cleaned))return;
                renderDbTable();
                // Re-render saved cards if visible
                if (typeof renderSavedCards === 'function') renderSavedCards();
                alert('✅ All saved results deleted! Students are still in the database.');
            }
        });
    }

    // Fix Shifted Columns button
    const fixColumnsBtn = document.getElementById('fixColumnsBtn');
    if (fixColumnsBtn) {
        fixColumnsBtn.addEventListener('click', () => {
            const db = getDb();
            let fixedCount = 0;
            const classPattern = /^(LKG|UKG|1ST|2ND|3RD|4TH|5TH|6TH|7TH|8TH|9TH|10TH|11TH|12TH)$/i;
            const numPattern   = /^\d+(\.\d+)?$/;

            const repaired = db.map(s => {
                const isShifted = classPattern.test((s.fatherName || '').trim())
                               && (s.classSection || '').includes(' ');
                if (!isShifted) return s;
                fixedCount++;

                // Rescue marks from wrong fields BEFORE overwriting
                const subjects = {};
                if (numPattern.test((s.motherName   || '').trim())) subjects['HINDI']             = parseFloat(s.motherName.trim());
                if (numPattern.test((s.address      || '').trim())) subjects['ENGLISH']           = parseFloat(s.address.trim());
                if (numPattern.test((s.dob          || '').trim())) subjects['MATHEMATICS']       = parseFloat(s.dob.trim());
                if (numPattern.test((s.examName     || '').trim())) subjects['SCIENCE']           = parseFloat(s.examName.trim());
                if (numPattern.test((s.sessionYear  || '').trim())) subjects['COMPUTER']          = parseFloat(s.sessionYear.trim());
                if (numPattern.test((s.termName     || '').trim())) subjects['GENERAL KNOWLEDGE'] = parseFloat(s.termName.trim());
                if (numPattern.test((s.minMarksVal  || '').trim())) subjects['ART AND CRAFT']     = parseFloat(s.minMarksVal.trim());

                const subjectsData = Object.keys(subjects).length > 0
                    ? Object.entries(subjects).map(([n, m]) => `${n}:${m}`).join('|')
                    : (s.subjectsData || '');

                return {
                    ...s,
                    classSection: s.fatherName.trim().toUpperCase(),
                    fatherName:   s.classSection.trim().toUpperCase(),
                    motherName:   s.studentName.trim().toUpperCase(),
                    studentName:  s.studentName.trim().toUpperCase(),
                    address:      '',
                    dob:          '',
                    examName:     '',
                    sessionYear:  '',
                    termName:     '',
                    minMarksVal:  '',
                    subjectsData: subjectsData
                };
            });

            if (fixedCount === 0) {
                alert('No shifted data found. Columns already look correct!');
                return;
            }

            saveDb(repaired);
            renderDbTable();
            alert('Fixed ' + fixedCount + ' records!\n\nClass, Father Name, Mother Name - all correct.\nSubject marks moved to correct rows.\nAddress / DOB / Exam fields cleared.');
        });
    }

    function updateDashboardStats() {
        const db = getDb();
        const totalStudents = db.length;
        
        const classes = new Set([...schoolState.data.classes,...db.map(row=>normalizeClassValue(row.classSection))].filter(Boolean));
        const totalClasses=classes.size;
        for(const id of ['dbClass','filterClassDb','selectClassToGenerate','selectClassBulk']){
            const select=document.getElementById(id);
            if(!select)continue;
            for(const option of [...select.options]) if(option.dataset.custom&&!classes.has(option.value))option.remove();
            for(const cls of classes) if(![...select.options].some(o=>o.value===cls)){
                const option=new Option(cls,cls);
                option.dataset.custom='yes';
                select.add(option);
            }
        }

        // Calculate generated results
        const totalResults = db.filter(s => !!s.subjectsData).length;

        // Update UI
        const totalStudentsEl = document.getElementById('statTotalStudents');
        const totalClassesEl = document.getElementById('statTotalClasses');
        const totalResultsEl = document.getElementById('statTotalResults');

        if (totalStudentsEl) totalStudentsEl.textContent = totalStudents;
        if (totalClassesEl) totalClassesEl.textContent = totalClasses;
        if (totalResultsEl) totalResultsEl.textContent = totalResults;
    }

    function studentRow(student) {
        const row = document.createElement('tr');
        const name = String(student.studentName || '').trim();
        const initials = name.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('');
        const done = !!student.subjectsData;
        // The template contains only static markup. Imported values stay plain text.
        row.innerHTML = '<td><div class="person"><span aria-hidden="true"></span><strong></strong></div></td>' +
            '<td><span class="class-tag"></span></td><td class="parent-name"></td>' +
            '<td class="portal-student-cell"></td><td><span class="result-tag"></span></td>' +
            '<td class="row-actions"><button type="button" class="edit-student-btn"><i class="ph ph-pencil-simple"></i></button>' +
            '<button type="button" class="delete-btn"><i class="ph ph-trash"></i></button></td>';
        const avatar = row.querySelector('.person span');
        avatar.textContent = initials.toUpperCase() || '?';
        avatar.className = 'tone-' + ((name.codePointAt(0) || 0) % 5);
        const label = row.querySelector('strong');
        label.textContent = name || 'Unnamed student';
        if (student.admitCardNo) {
            const identifier = document.createElement('small');
            identifier.textContent = 'ID ' + student.admitCardNo;
            label.append(identifier);
        }
        row.querySelector('.class-tag').textContent = (student.classSection || '—')+(student.academicCompleted?' · Completed':'');
        const transport=document.createElement('small');transport.textContent='Transport: '+(student.usesTransport===true?'Yes':student.usesTransport===false?'No':'Not set');label.append(transport);
        row.querySelector('.parent-name').textContent = student.fatherName || '—';
        const portalCell=row.querySelector('.portal-student-cell');
        const number=document.createElement('small');number.textContent=student.portalRollNumber||'Available after save';portalCell.append(number);
        if(!student.academicCompleted&&sessionStorage.currentUser!=='demo@school.com'){
            const btn=document.createElement('button');btn.type='button';btn.className='btn-secondary rf-portal-row-button';btn.textContent=student.portalEnabled?(student.portalInitialAvailable?'Reveal password':'Reset password'):'Generate password';btn.dataset.member=student.id;btn.dataset.action=student.portalEnabled?(student.portalInitialAvailable?'reveal':'reset'):'issue';btn.addEventListener('click',()=>window.RFPortalCredential?.('student',student.id,btn.dataset.action,name));portalCell.append(btn);
        }
        const tag = row.querySelector('.result-tag');
        tag.classList.toggle('generated', done);
        tag.textContent = done ? 'Generated' : 'Pending';
        row.querySelectorAll('.row-actions button').forEach(button => {
            button.dataset.id = student.id;
            button.title = (button.classList.contains('delete-btn') ? 'Delete ' : 'Edit ') + name;
            button.setAttribute('aria-label', button.title);
        });
        return row;
    }

    function renderDbTable() {
        if (!dbTableBody) return;
        updateDashboardStats();
        const filter = filterClassDb.value;
        const query = recordSearch.value.trim().toLowerCase();
        const filtered = getDb().filter(s => {
            if (filter !== 'ALL' && normalizeClassValue(s.classSection) !== filter) return false;
            return !query || [s.studentName, s.fatherName, s.motherName, s.id, s.admitCardNo, s.panId, s.studentPen]
                .some(value => String(value ?? '').toLowerCase().includes(query));
        }).sort((a, b) => String(a.studentName || '').localeCompare(String(b.studentName || '')));

        const count = filtered.length;
        const limit = Number(recordLimit.value) || count || 1;
        recordPage = Math.max(0, Math.min(recordPage, Math.ceil(count / limit) - 1));
        const start = recordPage * limit;
        const end = Math.min(start + limit, count);
        const rows = document.createDocumentFragment();
        for (const student of filtered.slice(start, end)) rows.append(studentRow(student));
        if (!count) {
            const row = document.createElement('tr');
            const message = document.createElement('td');
            message.colSpan = 6;
            message.className = 'empty-records';
            message.textContent = query || filter !== 'ALL' ? 'No matches. Try another name or class.' :
                'No students yet. Add a student or import a class list to get started.';
            row.append(message);
            rows.append(row);
        }
        dbTableBody.replaceChildren(rows);
        document.getElementById('recordCount').textContent = count;
        document.getElementById('recordRange').textContent = count
            ? (start + 1) + '–' + end + ' of ' + count : '0 records';
        prevRecords.disabled = start === 0;
        nextRecords.disabled = end === count;
    }

    // Export & Import Logic (Excel / CSV)
    const exportDbBtn = document.getElementById('exportDbBtn');
    const importDbClicker = document.getElementById('importDbClicker');
    const importDbFile = document.getElementById('importDbFile');

    function convertToCSV(objArray) {
        let str = "ID,Class/Section,Student Name,Father's Name,Mother's Name,PAN / PEN ID,DOB,Exam Name,Session,Term,Min Marks,Subjects & Marks,Total Obtained,Max Marks,Percentage,Grade,CGPA,Result Status,Remarks,School Reopen,CoScholastic,Address,Mobile Number,Category,Admission Date,Admission Year Start,Admission Date Precision\r\n";
        for (let i = 0; i < objArray.length; i++) {
            const s = objArray[i];
            // RFC-compatible CSV: escape every field, preserve numeric zero,
            // and retain all columns even when optional values are blank.
            const csvCell = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';
            const fields = [s.id,s.classSection,s.studentName,s.fatherName,s.motherName,s.panId,
                s.dob,s.examName,s.sessionYear,s.termName,s.minMarksVal,s.subjectsData,s.grandTotal,
                s.maxTotalMarks,s.percentage,s.overallGrade,s.cgpa,s.resultStatus,s.autoRemark,
                s.reopenDate,s.coScholasticData,s.address,s.mobileNumber,s.category,s.admissionDatePrecision==='month'?s.admissionDate?.slice(0,7):s.admissionDate,s.admissionYearStart,s.admissionDatePrecision];
            str += fields.map(csvCell).join(',') + '\r\n';
        }
        return str;
    }

    function parseCSVRow(text) {
        let ret = [], inQuote = false, value = '';
        for (let i = 0; i < text.length; i++) {
            let char = text[i];
            if (inQuote) {
                if (char === '"') {
                    if (text[i+1] === '"') { value += '"'; i++; }
                    else inQuote = false;
                } else value += char;
            } else {
                if (char === '"') inQuote = true;
                else if (char === ',') { ret.push(value); value = ''; }
                else value += char;
            }
        }
        ret.push(value);
        return ret.map(v => v.trim());
    }

    if (exportDbBtn) {
        exportDbBtn.addEventListener('click', async () => {
            let db;try{db=await fetchRoster();renderDbTable();}catch(err){alert(err.message);return;}
            if (db.length === 0) {
                alert("The database is empty. There is nothing to export.");
                return;
            }
            const csvData = convertToCSV(db);
            const blob = new Blob([csvData], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            
            const downloadAnchorNode = document.createElement('a');
            downloadAnchorNode.setAttribute("href", url);
            downloadAnchorNode.setAttribute("download", "students_backup.csv");
            document.body.appendChild(downloadAnchorNode); 
            downloadAnchorNode.click();
            downloadAnchorNode.remove();
        });
    }

    if (importDbClicker && importDbFile) {
        importDbClicker.addEventListener('click', () => {
            importDbFile.click();
        });

        importDbFile.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;

            try {
                const extension = file.name.split('.').pop().toLowerCase();
                if (!['csv', 'xlsx', 'xls'].includes(extension)) {
                    alert("Unsupported file type. Please select a CSV, XLSX, or XLS file.");
                    return;
                }

                const reader = new FileReader();
                const workbook = await new Promise((resolve, reject) => {
                    reader.onload = (event) => {
                        try {
                            const readOptions = extension === 'csv'
                                ? { type: 'string',raw:true }
                                : { type: 'array' };
                            resolve(XLSX.read(event.target.result, readOptions));
                        } catch (error) {
                            reject(error);
                        }
                    };
                    reader.onerror = () => reject(reader.error || new Error("Unable to read the selected file."));
                    if (extension === 'csv') reader.readAsText(file);
                    else reader.readAsArrayBuffer(file);
                });

                if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
                    throw new Error("The selected file does not contain a readable worksheet.");
                }

                // Read every worksheet. Supports both Result Forge backups (22 columns)
                // and school student lists (S.No, Class, Name, PEN, Father, Mother).
                const importedData = [];
                const makeImportId = () => 'import_' + (globalThis.crypto?.randomUUID?.() || (Date.now() + '_' + Math.random().toString(36).slice(2)));
                const clean = value => String(value ?? '').trim();
                // School exports use NA/NOT AVAILABLE as placeholders, not real PEN IDs.
                const cleanPen = value => {
                    const pen = clean(value).toUpperCase();
                    return ['', 'NA', 'N/A', 'NOT AVAILABLE', 'NOT APPLICABLE', 'NONE', 'NULL', '-', '--'].includes(pen) ? '' : pen;
                };
                const normal = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, '');
                const normalizeImportedClass = value => {
                    const raw = clean(value).toUpperCase().replace(/\s+/g, '');
                    const romanClasses = {
                        I: '1ST', II: '2ND', III: '3RD', IV: '4TH', V: '5TH',
                        VI: '6TH', VII: '7TH', VIII: '8TH', IX: '9TH', X: '10TH'
                    };
                    return romanClasses[raw] || raw;
                };
                const isBlankRow = row => !row || !row.some(value => clean(value) !== '');

                workbook.SheetNames.forEach((sheetName, sheetIndex) => {
                    const sheet = workbook.Sheets[sheetName];
                    const rows = XLSX.utils.sheet_to_json(sheet, {
                        header: 1, defval: '', raw: false, dateNF:'yyyy-mm-dd', blankrows: false
                    });
                    if (!rows || !rows.length) return;

                    // Locate a header row even when a title/blank rows appear above it.
                    const headerIndex = rows.findIndex(row => {
                        const headers = row.map(normal);
                        return headers.some(h => ['class', 'classsection', 'classsectionname', 'standard', 'grade'].includes(h)) &&
                            headers.some(h => ['name', 'studentname', 'nameofstudent', 'studentsname', 'fullname'].includes(h));
                    });
                    const headers = headerIndex >= 0 ? rows[headerIndex].map(normal) : [];
                    const headerLabels = headerIndex >= 0 ? rows[headerIndex].map(clean) : [];
                    const buildExtraDetails = (row, excluded = new Set(), labels = headerLabels) => {
                        const extra = {};
                        row.forEach((value, colIndex) => {
                            const valueText = clean(value);
                            if (excluded.has(colIndex) || !valueText) return;
                            const label = clean(labels[colIndex]) || ('Column ' + String.fromCharCode(65 + colIndex));
                            extra[label] = valueText;
                        });
                        return extra;
                    };
                    const findCol = (...names) => headers.findIndex(h => names.includes(h));
                    const classCol = findCol('class', 'classsection', 'classsectionname', 'standard', 'grade');
                    const nameCol = findCol('name', 'studentname', 'nameofstudent', 'studentsname', 'fullname');
                    const penCol = findCol('studentpen', 'pen', 'pennumber', 'studentid', 'penid', 'permanenteducationnumber');
                    const fatherCol = findCol('fathername', 'fathersname', 'father', 'guardianname');
                    const motherCol = findCol('mothername', 'mothersname', 'mother');
                    const addressCol=findCol('address','homeaddress','residentialaddress','studentaddress','addr');
                    const mobileCol=findCol('mobilenumber','mobileno','mobile','phonenumber','phoneno','phone','contactnumber','parentmobilenumber');
                    const categoryCol=findCol('category','castecategory','socialcategory');
                    const admitNumberCol=findCol('admitcardno','admissionnumber','admissionno','admitcardnumber');
                    const admissionDateCol=findCol('admissiondate','actualadmissiondate','dateofadmission');
                    const admissionYearCol=findCol('admissionyearstart');
                    const admissionPrecisionCol=findCol('admissiondateprecision');
                    const admissionFields=row=>({...((admissionPrecisionCol>=0&&clean(row[admissionPrecisionCol]))?{admissionDatePrecision:clean(row[admissionPrecisionCol])}:{}),...((admissionDateCol>=0&&clean(row[admissionDateCol]))?{admissionDate:clean(row[admissionDateCol])}:{}),...((admissionYearCol>=0&&clean(row[admissionYearCol]))?{admissionYearStart:Number(clean(row[admissionYearCol]))}:{})});

                    // Standard Result Forge backup has ID, Class, Student Name, Father's Name...
                    const backupHeader = headers.length >= 7 &&
                        headers[0] === 'id' &&
                        headers.some(h => h === 'studentname') &&
                        headers.some(h => h === 'classsection' || h === 'class');
                    if (backupHeader) {
                        rows.slice(headerIndex + 1).forEach((row, index) => {
                            if (isBlankRow(row) || row.length < 7) return;
                            const student = {
                                id: makeImportId(),
                                classSection: clean(row[1]),
                                studentName: clean(row[2]),
                                fatherName: clean(row[3]),
                                motherName: clean(row[4]),
                                // Read backup columns by their header names so reordered/new columns are not lost.
                                address: addressCol>=0?clean(row[addressCol]):'',
                                ...(mobileCol>=0?{mobileNumber:clean(row[mobileCol])}:{}),
                                ...(categoryCol>=0?{category:clean(row[categoryCol])}:{}),
                                ...admissionFields(row),
                                dob: clean(row[headers.indexOf('dob')] ?? row[6]),
                                examName: clean(row[headers.indexOf('examname')] ?? row[7]),
                                sessionYear: clean(row[headers.indexOf('sessionyear')] ?? row[8]) || null,
                                termName: clean(row[headers.indexOf('termname')] ?? row[9]) || null,
                                minMarksVal: clean(row[headers.indexOf('minmarksval')] ?? row[10]) || null,
                                subjectsData: clean(row[headers.indexOf('subjectsdata')] ?? row[11]),
                                grandTotal: clean(row[headers.indexOf('grandtotal')] ?? row[12]) || null,
                                maxTotalMarks: clean(row[headers.indexOf('maxtotalmarks')] ?? row[13]),
                                percentage: clean(row[headers.indexOf('percentage')] ?? row[14]),
                                overallGrade: clean(row[headers.indexOf('overallgrade')] ?? row[15]),
                                cgpa: clean(row[headers.indexOf('cgpa')] ?? row[16]),
                                resultStatus: clean(row[headers.indexOf('resultstatus')] ?? row[17]),
                                autoRemark: clean(row[headers.findIndex(h => h.replace(/[^a-z0-9]/g, '') === 'autoremark')] ?? row[18]),
                                reopenDate: clean(row[headers.indexOf('reopendate')] ?? row[19]) || null,
                                coScholasticData: clean(row[headers.indexOf('coscholasticdata')] ?? row[20]) || null,
                                panId: clean(row[headers.findIndex(h => ['panid','panpenid','studentpen','pen'].includes(h))] ?? row[21]).toUpperCase(),
                                studentPen: clean(row[headers.findIndex(h => ['studentpen','panpenid','pen'].includes(h))] ?? row[21]),
                                extraDetails: buildExtraDetails(row, new Set(headers.map((h, i) => ['id','classsection','class','studentname','fathername','mothername','address','dob','examname','sessionyear','termname','minmarksval','subjectsdata','grandtotal','maxtotalmarks','percentage','overallgrade','cgpa','resultstatus','autorem​ark','reopendate','coscholasticdata','panid','panpenid','studentpen','pen'].includes(h) ? i : -1).filter(i => i >= 0)))
                            };
                            addImportedStudent(student);
                        });
                        return;
                    }

                    // School list: headers may be on row 3 after a title.
                    // Other class-wise sheets may have no header and use A:F directly.
                    const dataStart = headerIndex >= 0 ? headerIndex + 1 :
                        (sheetIndex === 0 ? 0 : 0);
                    rows.slice(dataStart).forEach((row, index) => {
                        if (isBlankRow(row)) return;
                        let cls, name, pen, father, mother;
                        if (headerIndex >= 0 && classCol >= 0 && nameCol >= 0) {
                            cls = clean(row[classCol]);
                            name = clean(row[nameCol]);
                            pen = penCol >= 0 ? clean(row[penCol]) : '';
                            father = fatherCol >= 0 ? clean(row[fatherCol]) : '';
                            mother = motherCol >= 0 ? clean(row[motherCol]) : '';
                        } else {
                            // Skip title/header-like rows; accept only rows with class + name.
                            if (normal(row[1]) === 'class' || normal(row[2]) === 'name') return;
                            cls = clean(row[1]);
                            name = clean(row[2]);
                            pen = clean(row[3]);
                            father = clean(row[4]);
                            mother = clean(row[5]);
                        }
                        if (/^(class|total|grand total)$/i.test(cls) ||
                            /^(name|student name|list of all students)/i.test(name)) return;
                        if(!cls||!name){
                            if(headerIndex>=0&&classCol>=0&&nameCol>=0&&(cls||name))
                                throw Object.assign(Error('Student name and class are required for every student record. Review the import file.'),{studentInput:true});
                            return;
                        }
                        addImportedStudent({
                            id: 'import_' + Date.now() + '_' + sheetIndex + '_' + index + '_' + Math.random().toString(36).slice(2, 8),
                            classSection: normalizeImportedClass(cls),
                            studentName: name,
                            studentPen: pen,
                            panId: pen, // Display the Excel Student PEN in the existing PAN/PEN ID field.
                            fatherName: father,
                            motherName: mother,
                            address: addressCol>=0?clean(row[addressCol]):'',
                            ...(mobileCol>=0?{mobileNumber:clean(row[mobileCol])}:{}),
                            ...(categoryCol>=0?{category:clean(row[categoryCol])}:{}),
                                ...admissionFields(row),
                            dob: '',
                            ...(admitNumberCol>=0&&clean(row[admitNumberCol])?{admitCardNo:clean(row[admitNumberCol])}:{}),
                            extraDetails: buildExtraDetails(
                                row,
                                new Set(headerIndex >= 0
                                    ? [classCol, nameCol, penCol, fatherCol, motherCol, findCol('sno', 'serialno', 'srno', 'serialnumber')].filter(index => index >= 0)
                                    : [0, 1, 2, 3, 4, 5]),
                                headerIndex >= 0 ? headerLabels : row.map((_, colIndex) => 'Column ' + String.fromCharCode(65 + colIndex))
                            )
                        });
                    });
                });

                function importStudentIdentity(student){
                    const identityPart=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
                    return JSON.stringify([identityPart(student.studentName),identityPart(normalizeImportedClass(student.classSection)),identityPart(student.fatherName),identityPart(student.motherName)]);
                }
                function sameImportedStudent(existing,incoming){
                    const penA=cleanPen(existing.studentPen||existing.panId),penB=cleanPen(incoming.studentPen||incoming.panId);
                    if(penA&&penB)return penA===penB;
                    return importStudentIdentity(existing)===importStudentIdentity(incoming);
                }
                function addImportedStudent(student) {
                    if (!String(student.classSection||'').trim()||!String(student.studentName||'').trim())
                        throw Object.assign(Error('Student name and class are required for every student record. Review the import file.'),{studentInput:true});
                    // Merge repeated rows only if they identify the same student.
                    // Same names with different parents should never merge.
                    const match = importedData.find(existing => sameImportedStudent(existing,student));
                    if (match) {
                        Object.entries(student).forEach(([key, value]) => {
                            if (key === 'id') return;
                            if (key === 'extraDetails') {
                                match.extraDetails = { ...(match.extraDetails || {}), ...(value || {}) };
                            } else if ((match[key] === undefined || match[key] === null || match[key] === '') && value !== '') {
                                match[key] = value;
                            }
                        });
                        return;
                    }
                    student.id = makeImportId();
                    importedData.push(student);
                }

                if (importedData.length === 0) {
                    alert("No student records found. Please check that the Excel contains Class, Name, PEN, Father Name and Mother Name columns.");
                    return;
                }

                const currentUser = sessionStorage.getItem('currentUser');
                const existingDb = getDb();
                const mergeDatabase = confirm(
                    "Found " + importedData.length + " unique student records.\n\nClick OK to ADD them and fill missing student details.\nClick Cancel to stop the import. Existing student records will never be replaced."
                );
                if(!mergeDatabase)return;
                const isoToday=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
                const currentYear=window.rfCalendar.startYear(isoToday);
                importedData.forEach(student=>{student.newAdmission=student.admissionYearStart===currentYear;});

                // Preserve the demo account's 10-student maximum for both
                // replacement and merge imports.
                if (currentUser === 'demo@school.com') {
                    const allowedCount = Math.max(0, 10 - existingDb.length);
                    if (allowedCount === 0) {
                        alert("🚫 Demo account allows a maximum of 10 students. There is no room for additional imported students.");
                        return;
                    }
                    if (importedData.length > allowedCount) {
                        alert(`🚫 Demo account allows a maximum of 10 students only!\n\nOnly ${allowedCount} of the ${importedData.length} imported students will be added.`);
                        importedData.splice(allowedCount);
                    }
                }

                {
                    // Add only students not already in the account; update matching records with any missing imported details.
                    const merged = existingDb.map(student=>({...student}));
                    const mergeOneStudent = incoming => {
                        const matches=merged.map((existing,i)=>sameImportedStudent(existing,incoming)?i:-1).filter(i=>i!==-1);
                        if(matches.length>1)throw Object.assign(Error('This import matches more than one existing student. Review the duplicate student records before importing.'),{studentInput:true});
                        const matchIndex=matches[0]??-1;
                        if (matchIndex < 0) {
                            merged.push({ ...incoming });
                            return;
                        }
                        const existing = merged[matchIndex];
                        merged[matchIndex] = {
                            ...existing,
                            ...Object.fromEntries(Object.entries(incoming).filter(([key, value]) =>
                                key !== 'id' && (existing[key] === undefined || existing[key] === null || existing[key] === '') && value !== ''
                            )),
                            extraDetails: { ...(incoming.extraDetails || {}), ...(existing.extraDetails || {}) }
                        };
                    };
                    // Existing records, even legacy duplicates, keep their identity and ledger.
                    importedData.forEach(mergeOneStudent);
                    if(!await saveDb(merged))return;
                }

                renderDbTable();
                alert("Data imported successfully!");
            } catch (error) {
                console.error("Import Error:", error);
                alert(error.studentInput?error.message:"The file could not be imported. Please verify that it is a valid CSV, XLSX, or XLS file and try again.");
            } finally {
                importDbFile.value = ''; // Allow selecting the same file again.
            }
        });
    }

    // Render every additional Excel column on the result card without dropping source fields.
    // Keep imported school metadata in the database, but never print it on student result cards.
    // This excludes fields such as Section, Gender, Aadhaar, APAAR and Entry Status for every student.
    function renderExtraDetails(details) {
        const table = document.getElementById('extraDetailsTable');
        const body = document.getElementById('dispExtraDetails');
        if (body) body.innerHTML = '';
        if (table) table.style.display = 'none';
    }

    // Generate Results Logic
    const activeResultRows=(rows,cls)=>rows.filter(s=>!s.academicCompleted&&normalizeClassValue(s.classSection)===normalizeClassValue(cls));
    let currentClassList = [];
    let currentStudentIndex = 0,editingSavedResult=null,priorSavedPolicy=null;
    const selectClassToGenerate = document.getElementById('selectClassToGenerate');
    const studentProgress = document.getElementById('studentProgress');
    const currentStudentNum = document.getElementById('currentStudentNum');
    const totalStudentsNum = document.getElementById('totalStudentsNum');
    const nextStudentBtn = document.getElementById('nextStudentBtn');
    const backwardBtn = document.getElementById('backwardBtn');
    const forwardBtn = document.getElementById('forwardBtn');

    if(selectClassToGenerate) {
        selectClassToGenerate.addEventListener('change', (e) => {
            const cls = e.target.value;
            if(!cls) {
                currentClassList=[];currentStudentIndex=0;
                studentProgress.classList.add('hidden');
                document.getElementById('selectStudentToGenerate').disabled = true;
                document.getElementById('selectStudentToGenerate').innerHTML = '<option value="">-- Choose Student --</option>';
                return;
            }
            
            applyClassSubjectTemplate(cls);
            const freshDb = getDb();
            let dbStudents=activeResultRows(freshDb,cls);

            // Student rows are saved by the Excel import handlers; do not append
            // the temporary marks-import cache here, as that can create duplicates.

            currentClassList = dbStudents;
            currentClassList.sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '', undefined, { sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id)));

            if (currentClassList.length === 0) {
                studentProgress.classList.remove('hidden');
                studentProgress.style.borderColor = '#ef4444';
                studentProgress.style.background = 'rgba(239,68,68,0.06)';
                studentProgress.innerHTML = `
                    <span style="color:#ef4444; font-weight:600; font-size:0.9rem;">
                        ⚠️ No students found for class <strong>${cls}</strong>.<br>
                        <span style="font-size:0.8rem; font-weight:400; color:var(--text-muted);">
                            Please go to <strong>Manage Students</strong> tab and add students,
                            or use the <strong>Import Marks from Excel</strong> section above to import them.
                        </span>
                    </span>`;
                document.getElementById('selectStudentToGenerate').disabled = true;
                document.getElementById('selectStudentToGenerate').innerHTML = '<option value="">-- No Students --</option>';
                return;
            }

            // Reset progress bar style if it was in error state
            studentProgress.style.borderColor = '';
            studentProgress.style.background = '';
            studentProgress.innerHTML = `Currently editing: Student <span id="currentStudentNum">1</span> of <span id="totalStudentsNum">${currentClassList.length}</span>`;

            totalStudentsNum.textContent = currentClassList.length;
            studentProgress.classList.remove('hidden');
            currentStudentIndex = 0;
            updateStudentDropdown();
            loadStudent(currentStudentIndex);
        });
    }

    function updateStudentDropdown() {
        const studentSelect = document.getElementById('selectStudentToGenerate');
        if (!studentSelect) return;
        studentSelect.innerHTML = '<option value="">-- Choose Student --</option>';
        const searchInput = document.getElementById('searchStudentInput');
        if(searchInput) searchInput.value = '';
        if (currentClassList.length === 0) {
            studentSelect.disabled = true;
            return;
        }
        studentSelect.disabled = false;
        currentClassList.forEach((s, idx) => {
            const opt = document.createElement('option');
            opt.value = idx;
            const status = s.subjectsData ? "✅ Done" : "⏳ Pending";
            opt.textContent = `${idx + 1}. ${s.studentName} - ${status}`;
            if (s.subjectsData) {
                opt.style.color = "green";
            } else {
                opt.style.color = "red";
            }
            studentSelect.appendChild(opt);
        });
        studentSelect.value = currentStudentIndex;
    }

    const studentSelect = document.getElementById('selectStudentToGenerate');
    if (studentSelect) {
        studentSelect.addEventListener('change', (e) => {
            if(e.target.value === "") return;
            currentStudentIndex = parseInt(e.target.value);
            const imported=loadStudent(currentStudentIndex);
            const targetStudent = currentClassList[currentStudentIndex];
            if (targetStudent && targetStudent.subjectsData&&!imported) {
                // Generated, show the card
                const resultForm = document.getElementById('resultForm');
                if(resultForm) resultForm.dispatchEvent(new CustomEvent('submit',{detail:'preview'}));
                
                const resultCard = document.getElementById('resultCard');
                if(resultCard) {
                    resultCard.style.opacity = '0';
                    setTimeout(() => resultCard.style.opacity = '1', 50);
                }
            } else {
                // Clean UI to let them generate
                const resultCard = document.getElementById('resultCard');
                const appContainer = document.querySelector('#mainAppWrapper .app-container');
                const printBtn = document.getElementById('printBtn');
                const generateBtn = document.getElementById('generateResultBtn');
                const editResultBtn = document.getElementById('editResultBtn');
                
                if(resultCard) resultCard.classList.add('hidden');
                if(appContainer) appContainer.classList.remove('has-results');
                if(printBtn) printBtn.disabled = true;
                if(generateBtn) generateBtn.classList.remove('hidden');
                if(editResultBtn) editResultBtn.classList.add('hidden');
            }
        });
    }

    // Save one subject list per class in this browser so class setup is done once.
    const SUBJECT_TEMPLATE_STORAGE_KEY = 'resultForgeSubjectTemplatesV1';
    const SUBJECT_TEMPLATE_VERSION_KEY = 'resultForgeSubjectTemplateVersion';
    const EARLY_CLASS_SUBJECTS = ['HINDI', 'ENGLISH', 'MATH', 'RHYMES / CONVERSATION', 'ART & CRAFT'];
    const PRIMARY_CLASS_SUBJECTS = ['HINDI', 'ENGLISH', 'MATH', 'ENVIRONMENTAL STUDIES', 'COMPUTER', 'GK', 'ART & CRAFT'];
    function getSubjectTemplates() {
        try {
            const templates = JSON.parse(schoolState.getItem(SUBJECT_TEMPLATE_STORAGE_KEY) || '{}');
            const previousDefaults = ['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT'];
            const requestedDefaults = ['HINDI', 'ENGLISH', 'MATHEMATICS', 'S.S.T', 'SCIENCE', 'COMPUTER', 'SANSKRIT', 'GK', 'ART & CRAFT'];
            Object.keys(templates).forEach(key => {
                const current = templates[key];
                if (Array.isArray(current) &&
                    current.length === previousDefaults.length &&
                    current.every((name, index) => String(name).trim().toUpperCase() === previousDefaults[index].toUpperCase())) {
                    templates[key] = [...requestedDefaults];
                }
            });
            for(const key of ['PG','LKG','UKG']) templates[key]??=[...EARLY_CLASS_SUBJECTS];
            for(const key of ['1ST','2ND','3RD','4TH','5TH']) templates[key]??=[...PRIMARY_CLASS_SUBJECTS];
            return templates;
        } catch (_) { return {}; }
    }
    function classTemplateKey(value) {
        return String(value || '').trim().toUpperCase().replace(/\s+/g, ' ');
    }
    function saveClassSubjectTemplate() {
        if(editingSavedResult)return; // A historical correction must not replace current class subject presets.
        const classValue = selectClassToGenerate?.value || document.getElementById('classSection')?.value || '';
        const key = classTemplateKey(classValue);
        if (!key || !subjectsContainer) return;
        const names = [...subjectsContainer.querySelectorAll('input[name="subjectName[]"]')]
            .map(input => input.value.trim()).filter(Boolean);
        if (!names.length) return;
        const templates = getSubjectTemplates();
        templates[key] = [...new Set(names)];
        try { schoolState.setItem(SUBJECT_TEMPLATE_STORAGE_KEY, JSON.stringify(templates)); }
        catch (error) { console.warn('Could not save class subject template:', error); }
    }
    function applyClassSubjectTemplate(classValue) {
        const key = classTemplateKey(classValue);
        const names = getSubjectTemplates()[key];
        if (!key || !Array.isArray(names) || !names.length || !subjectsContainer) return false;
        const existingMarks = new Map();
        subjectsContainer.querySelectorAll('.subject-row').forEach(row => {
            const name = row.querySelector('input[name="subjectName[]"]')?.value.trim().toUpperCase();
            const marks = row.querySelector('input[name="obtainedMarks[]"]')?.value ?? '';
            if (name) existingMarks.set(name, marks);
        });
        subjectsContainer.innerHTML = '';
        names.forEach(name => addSubjectRow(name, existingMarks.get(name.toUpperCase()) ?? ''));
        return true;
    }
    if (subjectsContainer) {
        subjectsContainer.addEventListener('input', saveClassSubjectTemplate);
        subjectsContainer.addEventListener('change', saveClassSubjectTemplate);
    }

    function loadStudent(index,selectedResult=null) {
        if (!Number.isInteger(index) || index < 0 || index >= currentClassList.length) return;
        
        // Update dropdown if available
        const studentSelect = document.getElementById('selectStudentToGenerate');
        if (studentSelect && studentSelect.value != index) {
            studentSelect.value = index;
        }

        const liveStudent=currentClassList[index];
        const student=selectedResult?{...liveStudent,...selectedResult}:liveStudent;
        if(priorSavedPolicy){byId('minMarks').value=priorSavedPolicy.min;byId('aggregateMin').value=priorSavedPolicy.aggregate;byId('subjectRequired').checked=priorSavedPolicy.required;byId('subjectRules').value=priorSavedPolicy.rules;priorSavedPolicy=null;}
        editingSavedResult=selectedResult?{key:savedResultKey(selectedResult),isCurrent:!!liveStudent.subjectsData&&savedResultKey(liveStudent)===savedResultKey(selectedResult)}:null;
        for(const id of ['studentName','fatherName','motherName','classSection','dob','panId'])document.getElementById(id).readOnly=!!selectedResult;
        if(selectedResult){priorSavedPolicy=policy();const p=student.passingPolicy||{min:student.minMarksVal??33};byId('minMarks').value=p.min??33;byId('aggregateMin').value=p.aggregate??35;byId('subjectRequired').checked=p.required??true;byId('subjectRules').value=p.rules||'';}
        document.getElementById('studentName').value = student.studentName || '';
        document.getElementById('fatherName').value = student.fatherName || '';
        document.getElementById('motherName').value = student.motherName || '';
        document.getElementById('classSection').value = student.classSection || '';
        document.getElementById('dob').value = student.dob || '';
        const panInput = document.getElementById('panId');
        if (panInput) panInput.value = (student.panId || student.studentPen || 'NA').toString().trim().toUpperCase();
        
        byId('termName').value=student.termName?canonicalizeTermName(student):byId('termName').defaultValue;
        byId('examName').value=student.examName||byId('examName').defaultValue||'';
        sessionInput.value=student.sessionYear||defaultSession;
        byId('reopenDate').value=student.reopenDate||'';
        byId('teacherRemarks').value=student.autoRemark||'';
        // Load Co-Scholastic
        if (student.coScholasticData) {
            const grades = student.coScholasticData.split('|');
            if(grades.length >= 4) {
                document.getElementById('gradeDiscipline').value = grades[0];
                document.getElementById('gradeArt').value = grades[1];
                document.getElementById('gradeSports').value = grades[2];
                document.getElementById('gradeComputer').value = grades[3];
            }
        } else {
            document.getElementById('gradeDiscipline').value = '';
            document.getElementById('gradeArt').value = '';
            document.getElementById('gradeSports').value = '';
            document.getElementById('gradeComputer').value = '';
        }

        // An explicitly imported marks file takes precedence over the previous
        // result, except while intentionally correcting a selected saved result.
        // Loading is only a draft; the database changes when Generate is used.
        const subjectsContainer=document.getElementById('subjectsContainer');
        const match=!selectedResult&&excelImportedData.find(d=>String(d.studentId)===String(student.id));
        const importedMarksLoaded=!!(match&&Object.keys(match.subjects||{}).length);
        if(subjectsContainer){
            subjectsContainer.replaceChildren();
            if(importedMarksLoaded){
                Object.entries(match.subjects).forEach(([name,marks])=>addSubjectRow(name,marks));
            }else if(typeof student.subjectsData==='string'&&student.subjectsData){
                student.subjectsData.split('|').forEach(pair=>{const [name,marks]=pair.split(':');if(name&&marks!==undefined)addSubjectRow(name.trim(),marks.trim());});
            }else{
                const defaults=getSubjectTemplates()[classTemplateKey(student.classSection||selectClassToGenerate?.value)]||PRIMARY_CLASS_SUBJECTS;
                defaults.forEach(name=>addSubjectRow(name,''));
            }
        }

        // Once a class template exists, keep every student in that class on the same subject list.
        // Existing marks are retained for matching subject names; newly added subjects start blank.
        if (!student.subjectsData && !importedMarksLoaded && !applyClassSubjectTemplate(student.classSection || document.getElementById('classSection')?.value)) {
            saveClassSubjectTemplate();
        }
        
        currentStudentNum.textContent = index + 1;
        
        // Auto-render if this student is already generated
        if (student.subjectsData&&!importedMarksLoaded) {
            setTimeout(() => {
                const resultForm = document.getElementById('resultForm');
                if(resultForm) resultForm.dispatchEvent(new CustomEvent('submit',{detail:'preview'}));
                
                const resultCard = document.getElementById('resultCard');
                if(resultCard) {
                    resultCard.style.opacity = '0';
                    setTimeout(() => resultCard.style.opacity = '1', 50);
                }
            }, 50);
        } else {
            // Clean UI to let them generate
            const resultCard = document.getElementById('resultCard');
            const appContainer = document.querySelector('#mainAppWrapper .app-container');
            const printBtn = document.getElementById('printBtn');
            const generateBtn = document.getElementById('generateResultBtn');
            const editResultBtn = document.getElementById('editResultBtn');
            
            if(resultCard) resultCard.classList.add('hidden');
            if(appContainer) appContainer.classList.remove('has-results');
            if(printBtn) printBtn.disabled = true;
            if(generateBtn) generateBtn.classList.remove('hidden');
            if(editResultBtn) editResultBtn.classList.add('hidden');
        }
        return importedMarksLoaded;
    }

    function addSubjectRow(sub = '', marks = '') {
        const row = document.createElement('div');
        row.className = 'subject-row';
        row.innerHTML = `
            <input type="text" name="subjectName[]" placeholder="Subject" required>
            <input type="text" name="obtainedMarks[]" placeholder="Marks / letter grade / A (Absent)" inputmode="text" autocomplete="off">
            <button type="button" class="btn-remove" title="Remove Subject">×</button>
        `;
        row.querySelectorAll('input')[0].value=sub;
        row.querySelectorAll('input')[1].value=marks;
        row.querySelector('.btn-remove').addEventListener('click', () => {
            row.remove();
            saveClassSubjectTemplate();
            if (document.getElementById('resultCard') && !document.getElementById('resultCard').classList.contains('hidden')) {
                resultForm.dispatchEvent(new Event('submit'));
            }
        });
        subjectsContainer.appendChild(row);
    }

    // =============================================
    // EXCEL IMPORT — AUTO PARSE (No Mapping Needed)
    // =============================================
    let excelImportedData=[],excelImportRevision=0; // [{name, fatherName, motherName, classSection, address, dob, subjects:{...}}]

    const excelMarksFile  = document.getElementById('excelMarksFile');
    const excelImportBtn  = document.getElementById('excelImportBtn');
    const excelClearBtn   = document.getElementById('excelClearBtn');
    const excelStatusMsg  = document.getElementById('excelStatusMsg');

    function showExcelStatus(msg, isError = false) {
        if (!excelStatusMsg) return;
        excelStatusMsg.style.display = 'block';
        excelStatusMsg.textContent = msg;
        excelStatusMsg.style.color = isError ? '#ef4444' : '#10b981';
    }

    async function autoParseExcel(jsonData) {
        if (!jsonData.length) {
            showExcelStatus('❌ No data found in the file!', true);
            return;
        }

        const headers = Object.keys(jsonData[0]);

        // Auto-detect standard columns by header name
        const nameCol    = headers.find(h => /student\s*name|^name$/i.test(h))
                        || headers.find(h => /name/i.test(h) && !/father|mother/i.test(h));
        const fatherCol  = headers.find(h => /father/i.test(h));
        const motherCol  = headers.find(h => /mother/i.test(h));
        const classCol   = headers.find(h => /class|section/i.test(h));
        const addressCol = headers.find(h => /address|addr/i.test(h));
        const dobCol     = headers.find(h => /dob|date.*birth|birth.*date/i.test(h));
        const panCol     = headers.find(h => /^(pan\s*id|pan\s*pen\s*id|pan\s*\/\s*pen\s*id|student\s*pen|pen\s*id|pen)$/i.test(h.trim()));
        const rollCol    = headers.find(h => /roll|sr\.?\s*no|serial/i.test(h));
        const admissionCol=headers.find(h=>/^(admission|admit card)(\s*(no|number|id)\.?)?$/i.test(h.trim()));

        const skipCols = [nameCol, fatherCol, motherCol, classCol, addressCol, dobCol, panCol, rollCol,admissionCol].filter(Boolean);
        const subjectCols = headers.filter(h => !skipCols.includes(h));

        if (!nameCol) {
            showExcelStatus('❌ "Student Name" column not found. Please add a column named "Student Name" in your Excel file.', true);
            return;
        }

        // Parse all student rows
        const parsedRows = jsonData.map(row => {
            const rawName = String(row[nameCol] || '').trim().toUpperCase();
            if(!rawName){if(Object.values(row).some(v=>String(v??'').trim()))throw Error('Every marks row needs a student name.');return null;}
            const subjects = {};
            assess(subjectCols.map(col=>col+': '+String(row[col]??'').trim()).join('|'));
            subjectCols.forEach(col => {
                const val=String(row[col]??'').trim();
                subjects[col.trim().toUpperCase()]=val;
            });
            return {
                name:         rawName,
                fatherName:   fatherCol  ? String(row[fatherCol]  || '').trim() : '',
                motherName:   motherCol  ? String(row[motherCol]  || '').trim() : '',
                classSection: classCol   ? String(row[classCol]   || '').trim() : '',
                address:      addressCol ? String(row[addressCol] || '').trim() : '',
                dob:          dobCol     ? String(row[dobCol]     || '').trim() : '',
                panId:        panCol     ? String(row[panCol]     || '').trim().toUpperCase() : '',
                studentPen:   panCol     ? String(row[panCol]     || '').trim().toUpperCase() : '',
                admission: admissionCol?String(row[admissionCol]??'').trim():'',
                subjects
            };
        }).filter(Boolean);

        // Resolve every marks row to one stable student ID. Same-name pupils
        // must never receive each other's marks, even when in the same class.
        await window.rfStudents.flush(); // Do not discard another result edit while installing the next marks import.
        const db=getDb(),newStudents=[],resolved=[],usedIds=new Set();
        const norm=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/gu,' ').toUpperCase();
        const idKey=value=>norm(value).replace(/\s+/gu,'');
        const all=()=>[...db,...newStudents];
        for(const row of parsedRows){
            const label=row.name+(row.classSection?' · '+row.classSection:'');
            const nameMatches=all().filter(s=>norm(s.studentName)===norm(row.name)&&(!row.classSection||normalizeClassValue(s.classSection)===normalizeClassValue(row.classSection)));
            const byAdmission=row.admission?all().filter(s=>idKey(s.admitCardNo)===idKey(row.admission)):null;
            const byPen=row.studentPen?all().filter(s=>idKey(s.studentPen||s.panId)===idKey(row.studentPen)):null;
            let candidates=byAdmission||byPen||nameMatches;
            if(byAdmission&&byPen)candidates=byAdmission.filter(s=>byPen.some(p=>String(p.id)===String(s.id)));
            const filtered=candidates.filter(s=>nameMatches.includes(s)&&(!row.fatherName||norm(s.fatherName)===norm(row.fatherName))&&(!row.motherName||norm(s.motherName)===norm(row.motherName)));
            if(filtered.length>1||candidates.length&&!filtered.length||byAdmission?.length&&byPen?.length&&!filtered.length)
                throw Error('Marks row '+label+' matches multiple or conflicting student details. Add a valid admission/PEN number and check the parents’ names.');
            let student=filtered[0];
            if(!student){
                if(nameMatches.length)throw Error('Marks row '+label+' conflicts with an existing student. Check the admission/PEN number and parents’ names.');
                if(!row.classSection)throw Error('Choose a class for new student '+row.name+' in the marks file.');
                student={id:crypto.randomUUID(),newAdmission:false,studentName:row.name,fatherName:row.fatherName,motherName:row.motherName,
                    classSection:normalizeClassValue(row.classSection),address:row.address,dob:row.dob,
                    ...(row.studentPen?{studentPen:row.studentPen,panId:row.studentPen}:{}),...(row.admission?{admitCardNo:row.admission}:{})};
                newStudents.push(student);
            }
            if(student.academicCompleted)throw Error('Marks row '+label+' belongs to a completed pupil. Correct their previous results from Saved Results.');
            const studentId=String(student.id);
            if(usedIds.has(studentId))throw Error('More than one marks row matches '+label+'. Keep one row per student.');
            usedIds.add(studentId);resolved.push({...row,studentId});
        }
        if(!resolved.length)throw Error('No student marks were found in the file.');
        if(newStudents.length){
            if(!await saveDb([...db,...newStudents],false,newStudents))throw Error('Student records could not be saved. No new marks import was applied.');
            renderDbTable();refreshClassDropdown();
        }
        excelImportedData=resolved;excelImportRevision++;
        if(!editingSavedResult&&currentClassList[currentStudentIndex]&&resolved.some(row=>String(row.studentId)===String(currentClassList[currentStudentIndex].id)))loadStudent(currentStudentIndex);

        if (excelClearBtn) excelClearBtn.style.display = 'inline-flex';

        const classes = [...new Set(excelImportedData.map(s => s.classSection).filter(Boolean))];
        showExcelStatus(`✅ ${excelImportedData.length} students loaded from ${classes.length} class(es). Now select a class below — all details & marks will auto-fill!`);
    }

    if (excelImportBtn) {
        excelImportBtn.addEventListener('click', () => {
            if (excelMarksFile) excelMarksFile.click();
        });
    }

    if (excelMarksFile) {
        excelMarksFile.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            showExcelStatus('⏳ Loading file, please wait...');
            const reader = new FileReader();
            const handleWb = async (data,options) => {
                try{
                    const wb=XLSX.read(data,options),sheet=wb.Sheets[wb.SheetNames[0]];
                    if(!sheet)throw Error('The file has no readable worksheet.');
                    const jsonData=XLSX.utils.sheet_to_json(sheet,{defval:'',raw:false,dateNF:'yyyy-mm-dd'});
                    await autoParseExcel(jsonData);
                }catch(error){showExcelStatus((error.message||'Unable to import marks.')+(excelImportedData.length?' Previous loaded marks remain unchanged.':''),true);}
                finally{excelMarksFile.value='';}
            };
            reader.onerror=()=>{showExcelStatus('Could not read the marks file.',true);excelMarksFile.value='';};
            if (file.name.toLowerCase().endsWith('.csv')) {
                reader.onload = ev => handleWb(ev.target.result,{type:'string',raw:true});
                reader.readAsText(file);
            } else {
                reader.onload = ev => handleWb(ev.target.result,{type:'array'});
                reader.readAsArrayBuffer(file);
            }
        });
    }

    if (excelClearBtn) {
        excelClearBtn.addEventListener('click', () => {
            excelImportedData=[];excelImportRevision++;
            if (excelMarksFile) excelMarksFile.value = '';
            if (excelStatusMsg) excelStatusMsg.style.display = 'none';
            excelClearBtn.style.display = 'none';
        });
    }

    // Refresh class dropdown after DB update
    function refreshClassDropdown() {
        const sel = document.getElementById('selectClassToGenerate');
        if (!sel) return;
        const db = getDb();
        const classes = [...new Set(db.map(s => s.classSection).filter(Boolean))].sort();
        classes.forEach(cls => {
            if (![...sel.options].find(o => o.value === cls)) {
                const opt = document.createElement('option');
                opt.value = cls;
                opt.textContent = cls;
                sel.appendChild(opt);
            }
        });
    }


    const defaultSession=sessionInput.value;
    const byId=id=>document.getElementById(id);
    const policy=()=>({min:byId('minMarks').value,aggregate:byId('aggregateMin').value,
        required:byId('subjectRequired').checked,rules:byId('subjectRules').value});
    byId('savePolicy').onclick=async()=>{
        try{
            assess('Example: 100',policy());
            schoolState.set('policy',policy());
            await schoolState.flush();
            alert('School passing rules saved.');
        }catch(e){alert(e.message);}
    };
    const initialSubjects = PRIMARY_CLASS_SUBJECTS;
    initialSubjects.forEach(sub => addSubjectRow(sub));

    addSubBtn.addEventListener('click', () => {
        addSubjectRow();
        if (document.getElementById('resultCard') && !document.getElementById('resultCard').classList.contains('hidden')) {
            resultForm.dispatchEvent(new Event('submit'));
        }
    });

    // Live update when form is edited
    resultForm.addEventListener('input', (e) => {
        if(e.target.closest?.('#marksImportPanel')||e.target.matches?.('#selectClassToGenerate,#selectStudentToGenerate,#searchStudentInput'))return;
        const resultCard = document.getElementById('resultCard');
        if (resultCard && !resultCard.classList.contains('hidden')) {
            resultForm.dispatchEvent(new Event('submit'));
        }
    });
    resultForm.addEventListener('change', (e) => {
        if(e.target.closest?.('#marksImportPanel')||e.target.matches?.('#selectClassToGenerate,#selectStudentToGenerate,#searchStudentInput'))return;
        const resultCard = document.getElementById('resultCard');
        if (resultCard && !resultCard.classList.contains('hidden')) {
            resultForm.dispatchEvent(new Event('submit'));
        }
    });

    // Debounce result persistence: live preview fires on every input/change event.
    // This prevents overlapping full-database writes while keeping the latest edits.
    let resultSaveTimer = null,resultSaveVersion=null,resultSaveData=null;
    const pendingImportedResults=new Map();
    async function persistScheduledResults(){
        const consumed=new Map(pendingImportedResults);
        const saved=await saveDb(resultSaveData,false,null,resultSaveVersion);
        for(const [id,rev] of consumed){if(pendingImportedResults.get(id)===rev)pendingImportedResults.delete(id);if(saved&&rev===excelImportRevision)excelImportedData=excelImportedData.filter(row=>String(row.studentId)!==id);}
        return saved;
    }
    function scheduleResultSave(data,importedStudentId=null) {
        if(importedStudentId!==null)pendingImportedResults.set(String(importedStudentId),excelImportRevision);
        if (resultSaveTimer) clearTimeout(resultSaveTimer);
        resultSaveVersion=currentRosterVersion;
        resultSaveData=data;
        resultSaveTimer = setTimeout(() => {
            resultSaveTimer = null;
            persistScheduledResults();
        }, 450);
    }

    resultForm.addEventListener('submit', (e) => {
        if(e && e.preventDefault) e.preventDefault();
        let assessment;
        try{
            if(!validDateField(byId('dob')))throw Error('Enter a valid date of birth.');
            const pairs=[...subjectsContainer.querySelectorAll('.subject-row')].map(row=>{
                const [name,marks]=row.querySelectorAll('input');
                if(/[|:]/.test(name.value+marks.value))throw Error('Do not use | or : in subjects or marks.');
                return name.value+': '+marks.value;
            });
            assessment=assess(pairs.join('|'),policy());
            byId('marksError').textContent='';
        }catch(err){
            byId('marksError').textContent=err.message;
            byId('resultCard').classList.add('hidden');
            byId('printBtn').disabled=true;
            if(e.isTrusted)byId('marksError').scrollIntoView({block:'center'});
            return;
        }
        // Animate layout to split screen if not already
        const appContainer = document.querySelector('#mainAppWrapper .app-container');
        if (appContainer && !appContainer.classList.contains('has-results')) {
            appContainer.classList.add('has-results');
        }

        // Assign top student info
        const instName = document.getElementById('instName') ? document.getElementById('instName').value : 'YOUR SCHOOL NAME';
        const instTagline = document.getElementById('instTagline') ? document.getElementById('instTagline').value : 'A SCHOOL OF EXCELLENCE';
        
        document.getElementById('dispInstName').textContent = instName;
        document.getElementById('dispInstTagline').textContent = instTagline; updateDocumentAddress();
        
        // Affiliation Number & Board
        const instAff = document.getElementById('instAffiliation') ? document.getElementById('instAffiliation').value : '';
        const dispAff = document.getElementById('dispAffiliation');
        if(dispAff) {
            if(instAff.trim() !== '') {
                dispAff.textContent = 'Affiliation No - ' + instAff;
                dispAff.style.display = 'block';
            } else {
                dispAff.style.display = 'none';
            }
        }
        
        const boardVal = document.getElementById('boardSelect') ? document.getElementById('boardSelect').value : 'Affiliated to C.B.S.E. New Delhi';
        const dispBoard = document.getElementById('dispBoard');
        if(dispBoard) {
            if(boardVal !== 'none') {
                dispBoard.textContent = boardVal;
                dispBoard.style.display = 'block';
            } else {
                dispBoard.style.display = 'none';
            }
        }
        
        document.getElementById('dispStudentName').textContent = document.getElementById('studentName').value;
        document.getElementById('dispFatherName').textContent = document.getElementById('fatherName').value;
        document.getElementById('dispMotherName').textContent = document.getElementById('motherName').value;
        document.getElementById('dispClassSection').textContent = document.getElementById('classSection').value;
        document.getElementById('dispDob').textContent = document.getElementById('dob').value;
        const panDisplay = document.getElementById('dispPanId');
        if (panDisplay) panDisplay.textContent = (document.getElementById('panId')?.value || '').toUpperCase();
        renderExtraDetails(currentClassList[currentStudentIndex]?.extraDetails || {});
        
        // Assign term info (Remarks will be auto-calculated)
        document.getElementById('dispReopen').textContent = document.getElementById('reopenDate').value;
        
        const termNameInput = document.getElementById('termName');
        const termName = termNameInput ? termNameInput.value : 'TERM II';
        document.getElementById('dispTermName').textContent = termName.toUpperCase();
        
        document.getElementById('dispExamName').textContent = document.getElementById('examName') ? document.getElementById('examName').value : 'FINAL EXAM Marks Statement';
        document.getElementById('dispSessionYear').textContent = document.getElementById('sessionYear') ? document.getElementById('sessionYear').value : '';
        
        const minMarksVal = Number(policy().min);
        const subjectNames = document.querySelectorAll('input[name="subjectName[]"]');
        const obtained = document.querySelectorAll('input[name="obtainedMarks[]"]');
        
        const marksTableBody = document.getElementById('marksTableBody');
        marksTableBody.innerHTML = '';

        const grandTotal = assessment.grandTotal;
        const maxTotalMarks = assessment.maxTotalMarks;
        let hasFailedSubjects = false;
        let failedSubjects = [];

        for (let i = 0; i < subjectNames.length; i++) {
            const sub = subjectNames[i].value;
            const enteredValue = (obtained[i].value || '').trim().toUpperCase();
            const {marks,minimum,absent:isAbsent,letter,failed}=assessment.rows[i];


            let grade = 'E';
            if(letter){grade=letter;if(failed){hasFailedSubjects=true;failedSubjects.push(sub.toUpperCase());}}else if (isAbsent) {
                grade = 'A';
                hasFailedSubjects = true;
                failedSubjects.push(sub.toUpperCase() + ' (ABSENT)');
            } else {
                if(marks >= 91) grade = 'A1';
                else if(marks >= 81) grade = 'A2';
                else if(marks >= 71) grade = 'B1';
                else if(marks >= 61) grade = 'B2';
                else if(marks >= 51) grade = 'C1';
                else if(marks >= 41) grade = 'C2';
                else if(marks >= minimum) grade = 'D';

                if(marks < minimum) {
                    hasFailedSubjects = true;
                    failedSubjects.push(sub.toUpperCase());
                }
            }

            marksTableBody.innerHTML += `
                <tr>
                    <td>${new Option(sub.toUpperCase()).innerHTML}</td>
                    <td>${letter?'—':100}</td>
                    <td>${letter?'—':minimum}</td>
                    <td>${letter|| (isAbsent ? 'A' : marks)}</td>
                    <td>${grade}</td>
                </tr>
            `;
        }

        const percentage = maxTotalMarks?grandTotal / maxTotalMarks * 100:null;

        // Co-Scholastic grades are auto-assigned from the student's overall percentage.
        // All four areas use the same percentage-based grade as requested.
        const coScholasticGrade = percentage===null?'—':percentage >= 90 ? 'A+' :
            percentage >= 75 ? 'A' :
            percentage >= 60 ? 'B' :
            percentage >= 40 ? 'C' : 'D';

        const coScholasticFields = [
            ['gradeDiscipline', 'dispGradeDiscipline'],
            ['gradeArt', 'dispGradeArt'],
            ['gradeSports', 'dispGradeSports'],
            ['gradeComputer', 'dispGradeComputer']
        ];
        coScholasticFields.forEach(([inputId, displayId]) => {
            const input = document.getElementById(inputId);
            if (input) input.value = coScholasticGrade;
            const display = document.getElementById(displayId);
            if (display) display.textContent = coScholasticGrade;
        });
        const coScholasticString = Array(4).fill(coScholasticGrade).join('|');

        
        let overallGrade = assessment.overallGrade;
        let autoRemark = 'Failed, please meet the class teacher.';
        if(percentage >= 91) { overallGrade = 'A1'; autoRemark = 'Outstanding! Keep it up.'; }
        else if(percentage >= 81) { overallGrade = 'A2'; autoRemark = 'Excellent performance.'; }
        else if(percentage >= 71) { overallGrade = 'B1'; autoRemark = 'Very Good, keep improving.'; }
        else if(percentage >= 61) { overallGrade = 'B2'; autoRemark = 'Good, but needs more focus.'; }
        else if(percentage >= 51) { overallGrade = 'C1'; autoRemark = 'Satisfactory, hard work required.'; }
        else if(percentage >= 41) { overallGrade = 'C2'; autoRemark = 'Needs significant improvement.'; }
        else if(assessment.resultStatus==='Passed') { overallGrade = 'D'; autoRemark = 'Passed, needs careful attention.'; }
        
        if(assessment.resultStatus==='Graded'){autoRemark='Qualitative grades recorded.';}else if (assessment.resultStatus==='Passed') {
            if (hasFailedSubjects) {
                autoRemark = `Passed. Needs to work hard in: ${failedSubjects.join(', ')}`;
            }
        } else {
            if (hasFailedSubjects) {
                autoRemark = `Failed. Needs to work hard in: ${failedSubjects.join(', ')}`;
            } else {
                autoRemark = 'Failed, please meet the class teacher.';
            }
        }
        
        document.getElementById('dispRemarks').textContent = autoRemark;

        const cgpa = assessment.cgpa;
        const resultStatus = assessment.resultStatus;

        document.getElementById('dispTotalMarks').textContent = maxTotalMarks?`${grandTotal}/${maxTotalMarks}`:'—';
        document.getElementById('dispPercentage').textContent = assessment.percentage;
        document.getElementById('dispOverallGrade').textContent = overallGrade;
        document.getElementById('dispCGPA').textContent = cgpa;
        document.getElementById('dispResult').textContent = resultStatus;

        // --- Save to Database ---
        if(e.detail!=='preview' && currentStudentIndex>=0 && currentClassList.length > 0 && currentStudentIndex < currentClassList.length) {
            const currentStudentObj = currentClassList[currentStudentIndex];
            if(currentStudentObj.academicCompleted&&!editingSavedResult){alert('This student has completed schooling. Open Saved Results to correct historical records.');return;}
            const fullDb = getDb();
            const dbIndex = fullDb.findIndex(s => s.id === currentStudentObj.id);
            if(dbIndex !== -1) {
                // Formatting subjects string for CSV export
                let subStrArr = [];
                for (let i = 0; i < subjectNames.length; i++) {
                    subStrArr.push(`${subjectNames[i].value}: ${obtained[i].value || 0}`);
                }
                
                const priorResultClass=fullDb[dbIndex].classSection;
                if(!editingSavedResult){
                fullDb[dbIndex].studentName = document.getElementById('studentName').value;
                fullDb[dbIndex].fatherName = document.getElementById('fatherName').value;
                fullDb[dbIndex].motherName = document.getElementById('motherName').value;
                fullDb[dbIndex].classSection = document.getElementById('classSection').value;
                // Result forms do not contain Address; retain the student's contact/transport route.
                fullDb[dbIndex].dob = document.getElementById('dob').value;
                fullDb[dbIndex].panId = (document.getElementById('panId')?.value || '').trim().toUpperCase();
                }
                const termNameInputForSave = document.getElementById('termName');
                const newTermValue = termNameInputForSave ? termNameInputForSave.value : 'Term - 1';
                const newExamValue = document.getElementById('examName').value;
                const newSessionValue = document.getElementById('sessionYear').value;
                const newReopenValue = document.getElementById('reopenDate').value;
                const newSubjectsData = subStrArr.join(' | ');

                // Preserve existing saved results across different terms/sessions instead of overwriting them.
                const savedMap = (fullDb[dbIndex].savedResults && typeof fullDb[dbIndex].savedResults === 'object' && !Array.isArray(fullDb[dbIndex].savedResults))
                    ? { ...fullDb[dbIndex].savedResults }
                    : {};
                if (fullDb[dbIndex].subjectsData) {
                    const prevKey = savedResultKey(fullDb[dbIndex]);
                    if (!Object.values(savedMap).some(entry=>entry?.subjectsData&&savedResultKey(entry)===prevKey)) {
                        savedMap[prevKey] = {
                            classSection:priorResultClass,
                            passingPolicy:fullDb[dbIndex].passingPolicy,
                            examName: fullDb[dbIndex].examName,
                            sessionYear: fullDb[dbIndex].sessionYear,
                            termName: fullDb[dbIndex].termName,
                            minMarksVal: fullDb[dbIndex].minMarksVal,
                            reopenDate: fullDb[dbIndex].reopenDate,
                            coScholasticData: fullDb[dbIndex].coScholasticData,
                            subjectsData: fullDb[dbIndex].subjectsData,
                            grandTotal: fullDb[dbIndex].grandTotal,
                            maxTotalMarks: fullDb[dbIndex].maxTotalMarks,
                            percentage: fullDb[dbIndex].percentage,
                            overallGrade: fullDb[dbIndex].overallGrade,
                            cgpa: fullDb[dbIndex].cgpa,
                            resultStatus: fullDb[dbIndex].resultStatus,
                            autoRemark: fullDb[dbIndex].autoRemark
                        };
                    }
                }

                const newResultSnapshot = {
                    classSection:editingSavedResult?document.getElementById('classSection').value:fullDb[dbIndex].classSection,
                    passingPolicy:policy(),
                    examName: newExamValue,
                    sessionYear: newSessionValue,
                    termName: newTermValue,
                    minMarksVal: minMarksVal,
                    reopenDate: newReopenValue,
                    coScholasticData: coScholasticString,
                    subjectsData: newSubjectsData,
                    grandTotal: grandTotal,
                    maxTotalMarks: maxTotalMarks,
                    percentage: assessment.percentage,
                    overallGrade: overallGrade,
                    cgpa: cgpa,
                    resultStatus: resultStatus,
                    autoRemark: autoRemark
                };
                const newKey = savedResultKey(newResultSnapshot);
                for(const [key,entry] of Object.entries(savedMap))if(entry?.subjectsData&&(savedResultKey(entry)===newKey||editingSavedResult&&savedResultKey(entry)===editingSavedResult.key))delete savedMap[key];
                savedMap[newKey] = newResultSnapshot;
                fullDb[dbIndex].savedResults = savedMap;

                // Keep top-level fields synced with the latest generated result for compatibility with DB stats/exports.
                if(!editingSavedResult||editingSavedResult.isCurrent){const {classSection,...latest}=newResultSnapshot;Object.assign(fullDb[dbIndex],latest);}
                if(editingSavedResult)editingSavedResult.key=newKey;
                const importedId=!editingSavedResult&&excelImportedData.some(row=>String(row.studentId)===String(currentStudentObj.id))?currentStudentObj.id:null;
                scheduleResultSave(fullDb,importedId);
            }
        }

        applySchoolLogoToCard(resultCard);
        resultCard.style.removeProperty('display');
        resultCard.classList.remove('hidden');
        
        if (printBtn) printBtn.disabled = false;
        if (generateResultBtn) generateResultBtn.classList.remove('hidden');
        if (editResultBtn) editResultBtn.classList.add('hidden');
        
        if(nextStudentBtn) {
            nextStudentBtn.classList.remove('hidden');
            nextStudentBtn.disabled = currentStudentIndex >= currentClassList.length - 1;
        }
        if(backwardBtn) {
            backwardBtn.classList.remove('hidden');
            backwardBtn.disabled = currentStudentIndex <= 0;
        }
        if(forwardBtn) {
            forwardBtn.classList.remove('hidden');
            forwardBtn.disabled = currentStudentIndex >= currentClassList.length - 1;
        }
        
        // Auto-scroll to the result so the user doesn't have to scroll manually
        setTimeout(() => {
            resultCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 100);
        
    });

    // Fit the whole card, including signatures, INSIDE the A4 border on screen and print.
    function fitResultCardsToA4() {
        const pageHeightPx = 1060; // A4 printable height with 5mm margins.
        document.querySelectorAll('.result-card').forEach(card => {
            card.style.zoom = '1';
            card.style.setProperty('width', '200mm', 'important');
            card.style.setProperty('min-width', '200mm', 'important');
            card.style.setProperty('max-width', '200mm', 'important');
            card.style.setProperty('height', 'auto', 'important');
            card.style.setProperty('min-height', '0', 'important');
            card.style.setProperty('max-height', 'none', 'important');
            card.style.setProperty('padding', '4mm', 'important');
            card.style.setProperty('overflow', 'visible', 'important');
            card.style.setProperty('box-sizing', 'border-box', 'important');
            card.style.setProperty('display', 'flow-root', 'important');
            void card.offsetHeight;

            const top = card.getBoundingClientRect().top;
            let bottom = Math.max(card.scrollHeight, card.getBoundingClientRect().height);
            card.querySelectorAll('*').forEach(node => {
                const rect = node.getBoundingClientRect();
                if (rect.width || rect.height) bottom = Math.max(bottom, rect.bottom - top);
            });
            const scale = Math.min(1, pageHeightPx / Math.max(1, bottom)) * 0.97;
            card.style.zoom = String(scale);
        });
    }

    // Refit immediately after every result regeneration/edit, not only when Print is clicked.
    const resultFormElement = document.getElementById('resultForm');
    if (resultFormElement) {
        resultFormElement.addEventListener('submit', () => {
            requestAnimationFrame(() => requestAnimationFrame(fitResultCardsToA4));
        });
    }
    window.addEventListener('beforeprint', fitResultCardsToA4);
    window.addEventListener('afterprint', () => {
        requestAnimationFrame(fitResultCardsToA4);
    });

    printBtn.addEventListener('click', () => {
        const bulkPrintContainer = document.getElementById('bulkPrintContainer');
        if(bulkPrintContainer) bulkPrintContainer.innerHTML = '';
        window.print();
    });
    
    if (editResultBtn) {
        editResultBtn.addEventListener('click', () => {
            const resultCard = document.getElementById('resultCard');
            const appContainer = document.querySelector('#mainAppWrapper .app-container');
            const printBtn = document.getElementById('printBtn');
            const generateResultBtn = document.getElementById('generateResultBtn');
            
            if(resultCard) resultCard.classList.add('hidden');
            if(appContainer) appContainer.classList.remove('has-results');
            if(printBtn) printBtn.disabled = true;
            if(generateResultBtn) generateResultBtn.classList.remove('hidden');
            editResultBtn.classList.add('hidden');
            
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    }

    if (backwardBtn) {
        backwardBtn.addEventListener('click', () => {
            const cls = document.getElementById('selectClassToGenerate').value;
            if (cls) {
                const freshDb = getDb();
                let currentStudentId = null;
                if (currentClassList.length > 0 && currentStudentIndex < currentClassList.length) {
                    currentStudentId = currentClassList[currentStudentIndex].id;
                }
                currentClassList=activeResultRows(freshDb,cls);
                currentClassList.sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '', undefined, { sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id)));
                
                if (currentStudentId !== null) {
                    const newIndex = currentClassList.findIndex(s => s.id === currentStudentId);
                    if (newIndex !== -1) currentStudentIndex = newIndex;
                }

                if(currentClassList.length > 0 && currentStudentIndex > 0) {
                    currentStudentIndex--;
                    loadStudent(currentStudentIndex);
                    
                    if(nextStudentBtn) nextStudentBtn.disabled = false;
                    if(backwardBtn) backwardBtn.disabled = currentStudentIndex <= 0;
                    if(forwardBtn) forwardBtn.disabled = currentStudentIndex >= currentClassList.length - 1;
                }
            }
        });
    }

    if (forwardBtn) {
        forwardBtn.addEventListener('click', () => {
            const cls = document.getElementById('selectClassToGenerate').value;
            if (cls) {
                const freshDb = getDb();
                let currentStudentId = null;
                if (currentClassList.length > 0 && currentStudentIndex < currentClassList.length) {
                    currentStudentId = currentClassList[currentStudentIndex].id;
                }
                currentClassList=activeResultRows(freshDb,cls);
                currentClassList.sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '', undefined, { sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id)));
                
                if (currentStudentId !== null) {
                    const newIndex = currentClassList.findIndex(s => s.id === currentStudentId);
                    if (newIndex !== -1) currentStudentIndex = newIndex;
                }

                if (currentClassList.length > 0 && currentStudentIndex < currentClassList.length - 1) {
                    currentStudentIndex++;
                    loadStudent(currentStudentIndex);
                    
                    if(nextStudentBtn) nextStudentBtn.disabled = currentStudentIndex >= currentClassList.length - 1;
                    if(backwardBtn) backwardBtn.disabled = false;
                    if(forwardBtn) forwardBtn.disabled = currentStudentIndex >= currentClassList.length - 1;
                }
            }
        });
    }

    if (nextStudentBtn) {
        nextStudentBtn.addEventListener('click', () => {
            // ALWAYS fetch fresh from DB to catch students added in other tabs
            const cls = document.getElementById('selectClassToGenerate').value;
            if (cls) {
                const freshDb = getDb();
                
                // Remember who we are currently looking at before we refresh the list
                let currentStudentId = null;
                if (currentClassList.length > 0 && currentStudentIndex < currentClassList.length) {
                    currentStudentId = currentClassList[currentStudentIndex].id;
                }

                currentClassList=activeResultRows(freshDb,cls);
                currentClassList.sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '', undefined, { sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id)));
                
                // Find their new position in the freshly sorted list
                if (currentStudentId !== null) {
                    const newIndex = currentClassList.findIndex(s => s.id === currentStudentId);
                    if (newIndex !== -1) {
                        currentStudentIndex = newIndex;
                    }
                }

                const totalElem = document.getElementById('totalStudentsNum');
                if(totalElem) totalElem.textContent = currentClassList.length;
            }

            if (currentClassList.length > 0 && currentStudentIndex < currentClassList.length - 1) {
                // Auto-save the current student's form before moving
                const resultForm = document.getElementById('resultForm');
                if(resultForm) resultForm.dispatchEvent(new CustomEvent('submit',{detail:'preview'}));

                currentStudentIndex++;
                loadStudent(currentStudentIndex);
                
                if(nextStudentBtn) nextStudentBtn.disabled = currentStudentIndex >= currentClassList.length - 1;
                if(backwardBtn) backwardBtn.disabled = false;
                if(forwardBtn) forwardBtn.disabled = currentStudentIndex >= currentClassList.length - 1;
                
                // Hide result and show form cleanly for editing/review
                const resultCard = document.getElementById('resultCard');
                const appContainer = document.querySelector('#mainAppWrapper .app-container');
                const printBtn = document.getElementById('printBtn');
                const generateResultBtn = document.getElementById('generateResultBtn');
                const editResultBtn = document.getElementById('editResultBtn');
                
                if(resultCard) resultCard.classList.add('hidden');
                if(appContainer) appContainer.classList.remove('has-results');
                if(printBtn) printBtn.disabled = true;
                if(generateResultBtn) generateResultBtn.classList.remove('hidden');
                if(editResultBtn) editResultBtn.classList.add('hidden');
                
                window.scrollTo({ top: 0, behavior: 'smooth' });
            } else {
                alert("All students from this class have been processed!");
            }
        });
    }
    
    // Initialize DB Table if Manage Database tab is active
    renderDbTable();

    // Saved Results are grouped into Term + Session folders.
    let activeSavedTermKey = null;
    const canonicalizeExamName = value => {
        const cleaned = String(value || '').trim().replace(/\s+/g, ' ');
        const norm = normalizeFolderPart(cleaned);
        if (/^(TA|TARM|TARN|TERM)\s+(I|IST|1ST)\s+EXAM(\s+MARKS\s+STATEMENT)?$/.test(norm)) {
            return 'TERM-I EXAM Marks Statement';
        }
        return cleaned || 'Exam';
    };
    const isTermOneExamName = value => {
        const norm = normalizeFolderPart(value || '');
        return /^(TA|TARM|TARN|TERM)\s+(I|IST|1ST)\s+EXAM(\s+MARKS\s+STATEMENT)?$/.test(norm);
    };
    const canonicalizeTermName = student => {
        // Fix records where a Term I exam (TA-I / TA-IST / TARM-IST / etc.) was mistakenly tagged as TERM II.
        if (isTermOneExamName(student?.examName)) return 'Term - 1';
        const rawTerm = String(student?.termName || '').trim();
        const normTerm = normalizeFolderPart(rawTerm);
        if (!normTerm || normTerm === 'NO TERM') return 'Other';
        if (/^TERM\s*(I|1|1ST)$/.test(normTerm) || /^(1|1ST|FIRST)\s*TERM$/.test(normTerm)) return 'Term - 1';
        if (/^TERM\s*(II|2|2ND)$/.test(normTerm) || /^(2|2ND|SECOND)\s*TERM$/.test(normTerm)) return 'Term - 2';
        if (/^TERM\s*(III|3|3RD)$/.test(normTerm) || /^(3|3RD|THIRD)\s*TERM$/.test(normTerm)) return 'Term - 3';
        return rawTerm.replace(/\s+/g, ' ');
    };
    const savedTermKey = student => [
        normalizeFolderPart(canonicalizeTermName(student)),
        normalizeFolderPart(student.sessionYear || '')
    ].join('||');
    const savedResultKey=student=>JSON.stringify([savedTermKey(student),normalizeFolderPart(student.examName||'')]);
    // Student transfer files can be older than the active school's records.
    // Preserve live latest marks and every existing historical exam. Only add
    // imported exams that do not already exist under the same identity.
    const transferableResultFields=['classSection','passingPolicy','examName','sessionYear','termName','minMarksVal','reopenDate','coScholasticData','subjectsData','grandTotal','maxTotalMarks','percentage','overallGrade','cgpa','resultStatus','autoRemark'];
    function mergeImportedStudentResults(prior,imported){
        const merged={...prior,...imported,id:prior.id};
        const saved=(prior.savedResults&&typeof prior.savedResults==='object'&&!Array.isArray(prior.savedResults))?{...prior.savedResults}:{};
        const known=new Map(),incoming=new Map();
        const snapshot=(record,student)=>{
            const value=Object.fromEntries(transferableResultFields.filter(k=>Object.hasOwn(record,k)).map(k=>[k,record[k]]));
            if(!value.classSection)value.classSection=student.classSection;
            return value;
        };
        const keyOf=(entry,student)=>savedResultKey({...student,...entry});
        const addArchive=(key,value)=>{
            let slot='import:'+key;
            while(Object.hasOwn(saved,slot))slot+=':';
            saved[slot]=value;known.set(key,value);
        };
        for(const entry of Object.values(saved))if(entry?.subjectsData)known.set(keyOf(entry,prior),entry);
        if(prior.subjectsData){const key=savedResultKey(prior);if(!known.has(key))addArchive(key,snapshot(prior,prior));}
        if(imported.savedResults&&typeof imported.savedResults==='object'&&!Array.isArray(imported.savedResults)){
            for(const entry of Object.values(imported.savedResults))if(entry?.subjectsData)incoming.set(keyOf(entry,imported),snapshot(entry,imported));
        }
        if(imported.subjectsData&&!incoming.has(savedResultKey(imported)))incoming.set(savedResultKey(imported),snapshot(imported,imported));
        let retained=0;
        for(const [key,entry] of incoming){if(known.has(key))retained++;else addArchive(key,entry);}
        // A completed pupil's latest result is intentionally empty. Historical
        // marks from an older file must not reappear as a current result.
        if(prior.subjectsData||prior.academicCompleted)for(const field of transferableResultFields){
            if(field==='classSection')continue;
            if(Object.hasOwn(prior,field))merged[field]=prior[field];else delete merged[field];
        }
        if(Object.keys(saved).length)merged.savedResults=saved;else if(prior.savedResults)merged.savedResults=prior.savedResults;else delete merged.savedResults;
        return {student:merged,retained};
    }
    const savedTermLabel = student => [canonicalizeTermName(student), String(student.sessionYear || '').trim()].filter(Boolean).join(' · ');
    const getStudentAllResults = student => {
        const resultsByKey = new Map();
        if (student && student.savedResults && typeof student.savedResults === 'object' && !Array.isArray(student.savedResults)) {
            Object.values(student.savedResults).forEach(entry => {
                if (!entry || !entry.subjectsData) return;
                const merged = { ...student, ...entry };
                resultsByKey.set(savedResultKey(merged), merged);
            });
        }
        if (student && student.subjectsData) {
            const legacyKey = savedResultKey(student);
            if (!resultsByKey.has(legacyKey)) {
                resultsByKey.set(legacyKey, student);
            }
        }
        return [...resultsByKey.values()];
    };
    function renderSavedTermFolders() {
        const grid = document.getElementById('savedTermFolderGrid');
        const folderView = document.getElementById('savedTermFolders');
        const detailHeader = document.getElementById('savedTermDetailHeader');
        const filters = document.getElementById('savedResultFiltersPanel');
        if (!grid || !folderView || !filters) return;
        const groups = new Map();
        getDb().forEach(student => {
            getStudentAllResults(student).forEach(resultRecord => {
                const key = savedTermKey(resultRecord);
                const term = canonicalizeTermName(resultRecord);
                const session = String(resultRecord.sessionYear || '').trim();
                if (!groups.has(key)) groups.set(key, { key, label: savedTermLabel(resultRecord), term, session, count: 0 });
                groups.get(key).count++;
            });
        });
        grid.innerHTML = '';
        [...groups.values()].sort((a,b) => a.label.localeCompare(b.label, undefined, {numeric:true,sensitivity:'base'})).forEach(folder => {
            const button = document.createElement('button');
            button.type = 'button'; button.className = 'option-card';
            button.style.cssText = 'text-align:left;cursor:pointer;border:1px solid var(--border-light);padding:20px;display:flex;flex-direction:column;gap:8px;';
            const icon = document.createElement('span'); icon.innerHTML = '<i class="ph ph-folder-open" style="font-size:30px;color:var(--primary-color);"></i>';
            const title = document.createElement('strong'); title.textContent = folder.term;
            const session = document.createElement('span'); session.style.cssText='font-size:13px;color:var(--text-muted);'; session.textContent = folder.session ? 'Session: ' + folder.session : 'Session not specified';
            const count = document.createElement('span'); count.style.cssText='font-size:13px;color:var(--text-muted);'; count.textContent = folder.count + ' saved result(s)';
            button.append(icon,title,session,count);
            button.addEventListener('click', () => openSavedTermFolder(folder.key, folder.label));
            grid.appendChild(button);
        });
        if (!groups.size) grid.innerHTML = '<p style="color:var(--text-muted);">No saved results yet. Generate and save a result to create an exam folder.</p>';
        const showingFolder = !!activeSavedTermKey;
        folderView.classList.toggle('hidden', showingFolder);
        detailHeader?.classList.toggle('hidden', !showingFolder);
        filters.classList.toggle('hidden', !showingFolder);
        if (!showingFolder) {
            const bulkContainer = document.getElementById('bulkPrintContainer');
            if (bulkContainer) bulkContainer.innerHTML = '';
            document.getElementById('bulkPrintBtn')?.classList.add('hidden');
            const resultCardElem = document.getElementById('resultCard');
            if (resultCardElem) { resultCardElem.classList.add('hidden'); resultCardElem.style.setProperty('display', 'none', 'important'); }
            const appContainer = document.querySelector('#mainAppWrapper .app-container');
            if (appContainer) appContainer.classList.remove('has-results');
        }
    }
    function openSavedTermFolder(key, label) {
        activeSavedTermKey = key;
        const title = document.getElementById('savedTermDetailTitle');
        if (title) title.textContent = label;
        ['searchNameBulk','searchParentBulk','selectClassBulk'].forEach(id => { const el=document.getElementById(id); if(el) el.value=''; });
        renderSavedTermFolders();
        document.getElementById('selectClassBulk')?.dispatchEvent(new Event('change'));
    }
    document.getElementById('backToSavedTermsBtn')?.addEventListener('click', () => {
        activeSavedTermKey = null; renderSavedTermFolders();
    });

    // --- Bulk Print Logic ---
    const selectClassBulk = document.getElementById('selectClassBulk');
    const bulkPrintBtn = document.getElementById('bulkPrintBtn');
    const bulkPrintContainer = document.getElementById('bulkPrintContainer');
    let bulkPrintStudents = [];
    if (selectClassBulk && bulkPrintBtn) {
        const searchNameBulk = document.getElementById('searchNameBulk');
        const searchParentBulk = document.getElementById('searchParentBulk');
        function populateCardData(cardNode, student) {
        applySchoolLogoToCard(cardNode);
        const q = (sel) => cardNode.querySelector(sel);
        
        if(q('#dispStudentName')) q('#dispStudentName').textContent = student.studentName || '';
        if(q('#dispFatherName')) q('#dispFatherName').textContent = student.fatherName || '';
        if(q('#dispMotherName')) q('#dispMotherName').textContent = student.motherName || '';
        if(q('#dispClassSection')) q('#dispClassSection').textContent = student.classSection || '';
        if(q('#dispDob')) q('#dispDob').textContent = student.dob || '';
        if(q('#dispPanId')) q('#dispPanId').textContent = (student.panId || student.studentPen || 'NA').toString().trim().toUpperCase() || 'NA';
        renderExtraDetails(student.extraDetails || {});
        
        if(q('#dispTermName')) q('#dispTermName').textContent = (typeof canonicalizeTermName === 'function' ? canonicalizeTermName(student) : (student.termName || '')).toUpperCase();
        if(q('#dispExamName')) q('#dispExamName').textContent = student.examName || '';
        if(q('#dispSessionYear')) q('#dispSessionYear').textContent = student.sessionYear || '';
        if(q('#dispReopen')) q('#dispReopen').textContent = student.reopenDate || '';
        
        if (student.coScholasticData) {
            const grades = student.coScholasticData.split('|');
            if(grades.length >= 4) {
                if(q('#dispGradeDiscipline')) q('#dispGradeDiscipline').textContent = grades[0];
                if(q('#dispGradeArt')) q('#dispGradeArt').textContent = grades[1];
                if(q('#dispGradeSports')) q('#dispGradeSports').textContent = grades[2];
                if(q('#dispGradeComputer')) q('#dispGradeComputer').textContent = grades[3];
            }
        } else {
            if(q('#dispGradeDiscipline')) q('#dispGradeDiscipline').textContent = '';
            if(q('#dispGradeArt')) q('#dispGradeArt').textContent = '';
            if(q('#dispGradeSports')) q('#dispGradeSports').textContent = '';
            if(q('#dispGradeComputer')) q('#dispGradeComputer').textContent = '';
        }
        
        const marksBody = q('#marksTableBody');
        if(marksBody && student.subjectsData) {
            marksBody.innerHTML = '';
            const subs = student.subjectsData.split('|');
            subs.forEach(subStr => {
                const parts = subStr.split(':');
                if(parts.length >= 2) {
                    const name = parts[0].trim();
                    const checked=assess(subStr,student.passingPolicy||{min:student.minMarksVal??33}).rows[0];
                    const marks=checked.letter||(checked.absent?'A':checked.marks);
                    const minM=checked.minimum;
                    
                    let grade = 'E';
                    if(marks >= 91) grade = 'A1';
                    else if(marks >= 81) grade = 'A2';
                    else if(marks >= 71) grade = 'B1';
                    else if(marks >= 61) grade = 'B2';
                    else if(marks >= 51) grade = 'C1';
                    else if(marks >= 41) grade = 'C2';
                    else if(marks >= minM) grade = 'D';

                    marksBody.innerHTML += `
                        <tr>
                            <td style="text-align:left;">${new Option(name).innerHTML}</td>
                            <td>${checked.letter?'—':100}</td>
                            <td>${checked.letter?'—':minM}</td>
                            <td>${marks}</td>
                            <td>${checked.letter||(checked.absent?'A':grade)}</td>
                        </tr>
                    `;
                }
            });
        }
        
        if(q('#dispTotalMarks')) q('#dispTotalMarks').textContent = student.maxTotalMarks===0?'—':student.grandTotal!=null ? (student.grandTotal + '/' + (student.maxTotalMarks || '')) : '';
        if(q('#dispPercentage')) q('#dispPercentage').textContent = student.percentage==='—'?'—':student.percentage ? student.percentage + '%' : '';
        if(q('#dispOverallGrade')) q('#dispOverallGrade').textContent = student.overallGrade || '';
        if(q('#dispCGPA')) q('#dispCGPA').textContent = student.cgpa || '';
        
        const recalcStatus=student.resultStatus||'';
        const recalcRemark=student.autoRemark||'';
        if(q('#dispResult')) {
            const el = q('#dispResult');
            el.textContent = recalcStatus;
            el.className = 'italic-black ' + (recalcStatus === 'Failed' ? 'fail' : 'pass');
        }
        if(q('#dispRemarks')) q('#dispRemarks').textContent = recalcRemark;
    }


    function renderBulkPrint() {
            const cls = selectClassBulk.value;
            const searchName = searchNameBulk ? searchNameBulk.value.toLowerCase().trim() : '';
            const searchParent = searchParentBulk ? searchParentBulk.value.toLowerCase().trim() : '';
            const fullDb = getDb();
            
            const allTermResults = [];
            fullDb.forEach(student => {
                getStudentAllResults(student).forEach(record => allTermResults.push(record));
            });

            bulkPrintStudents = allTermResults.filter(s => {
                // A result is only "generated" if it has subjectsData
                if(!s.classSection || !s.subjectsData) return false;
                if (!activeSavedTermKey || savedTermKey(s) !== activeSavedTermKey) return false;
                if(cls && !s.classSection.toUpperCase().includes(cls.toUpperCase())) return false;
                
                if(searchName) {
                    const nameMatch = s.studentName && s.studentName.toLowerCase().includes(searchName);
                    if(!nameMatch) return false;
                }
                
                if(searchParent) {
                    const fatherMatch = s.fatherName && s.fatherName.toLowerCase().includes(searchParent);
                    const motherMatch = s.motherName && s.motherName.toLowerCase().includes(searchParent);
                    if(!fatherMatch && !motherMatch) return false;
                }
                
                return true;
            });
            
            const templateCard = document.getElementById('resultCard');
            bulkPrintContainer.innerHTML = '';
            // Keep the empty master/template card hidden in Saved Results.
            templateCard.classList.add('hidden');
            templateCard.style.setProperty('display', 'none', 'important');
            
            if (bulkPrintStudents.length > 0) {
                bulkPrintBtn.classList.remove('hidden');
                const appContainer = document.querySelector('#mainAppWrapper .app-container');
                if (appContainer) appContainer.classList.add('has-results');
                bulkPrintBtn.innerHTML = `<i class="ph ph-printer"></i> Print All ${bulkPrintStudents.length} Results`;
                
                bulkPrintStudents.forEach(student => {
                    const clone = templateCard.cloneNode(true);
                    clone.id = '';
                    clone.classList.remove('hidden');
                    clone.style.removeProperty('display');
                    clone.classList.add('bulk-print-card');
                    clone.style.margin = "0 auto";
                    clone.style.boxShadow = "0 10px 30px rgba(0,0,0,0.15)";
                    
                    // Add click to view modal
                    clone.addEventListener('click', () => {
                        const modal = document.getElementById('resultModal');
                        const cardContainer = document.getElementById('modalCardContainer');
                        if (modal && cardContainer) {
                            cardContainer.innerHTML = '';
                            const modalClone = clone.cloneNode(true);
                            // Ensure the clone inside modal doesn't have the click listener itself doing weird things
                            modalClone.style.margin = "0";
                            modalClone.style.boxShadow = "none";
                            cardContainer.appendChild(modalClone);
                            modal.classList.remove('hidden');
                        }
                    });
                    
                    populateCardData(clone, student);

                    // Keep an edit action with each saved result. Editing opens
                    // the existing student record in the Generate Results form.
                    const resultItem = document.createElement('div');
                    resultItem.className = 'saved-result-item';
                    resultItem.style.cssText = 'display:flex; flex-direction:column; align-items:center; gap:10px; width:100%;';
                    clone.style.cursor = 'pointer';
                    resultItem.appendChild(clone);

                    const editButton = document.createElement('button');
                    editButton.type = 'button';
                    editButton.className = 'btn-primary no-print';
                    editButton.innerHTML = '<i class="ph ph-pencil-simple"></i> Edit This Result';
                    editButton.style.cssText = 'margin:0 auto 1rem; display:flex; align-items:center; gap:8px;';
                    editButton.addEventListener('click', (event) => {
                        event.stopPropagation();
                        const generateTab = document.getElementById('tabGenerateBtn');
                        const classSelect = document.getElementById('selectClassToGenerate');
                        if (generateTab) generateTab.click();

                        if (!classSelect) {
                            alert('Generate Results section is unavailable. Please refresh and try again.');
                            return;
                        }

                        const liveStudent=getDb().find(item=>String(item.id)===String(student.id));
                        if(!liveStudent){alert('Student record is no longer available.');return;}
                        classSelect.value = normalizeClassValue(liveStudent.classSection||'');
                        if(liveStudent.academicCompleted){
                            currentClassList=[liveStudent];currentStudentIndex=0;
                            studentProgress.classList.remove('hidden');
                            studentProgress.style.borderColor='';studentProgress.style.background='';
                            studentProgress.innerHTML='Historical result correction: student completed schooling · <span id="currentStudentNum">1</span> of <span id="totalStudentsNum">1</span>';
                            updateStudentDropdown();
                        }else classSelect.dispatchEvent(new Event('change'));
                        const targetIndex = currentClassList.findIndex(item => String(item.id) === String(student.id));
                        if (targetIndex < 0) {
                            alert('Student record was not found. Please refresh the page and try again.');
                            return;
                        }

                        currentStudentIndex = targetIndex;
                        loadStudent(targetIndex,student);

                        // Render the existing result immediately. Once visible,
                        // the form's live-update handler saves later edits to
                        // this same student's record without creating a new one.
                        const editForm = document.getElementById('resultForm');
                        if (editForm) editForm.dispatchEvent(new CustomEvent('submit',{detail:'preview'}));
                        editForm?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    });
                    const actionRow = document.createElement('div');
                    actionRow.style.cssText = 'display:flex; justify-content:center; align-items:center; gap:10px; flex-wrap:wrap; margin:0 auto 1rem;';

                    editButton.style.margin = '0';
                    actionRow.appendChild(editButton);

                    const shareButton = document.createElement('button');
                    shareButton.type = 'button';
                    shareButton.className = 'btn-primary no-print';
                    shareButton.innerHTML = '<i class="ph ph-share-network"></i> Share';
                    shareButton.style.cssText = 'display:flex; align-items:center; gap:8px; margin:0;';
                    shareButton.addEventListener('click', async (event) => {
                        event.stopPropagation();
                        if (typeof window.html2canvas !== 'function') {
                            alert('Share feature is unavailable. Please refresh the page and try again.');
                            return;
                        }

                        const originalLabel = shareButton.innerHTML;
                        shareButton.disabled = true;
                        shareButton.innerHTML = '<i class="ph ph-spinner"></i> Preparing...';
                        try {
                            // Capture only this student's result card, never the page or action buttons.
                            const canvas = await window.html2canvas(clone, {
                                backgroundColor: '#ffffff',
                                scale: 2,
                                useCORS: true,
                                logging: false
                            });
                            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
                            if (!blob) throw new Error('Could not create result image');

                            const safeName = String(student.name || 'Student').replace(/[^a-z0-9-_]/gi, '_');
                            const file = new File([blob], safeName + '_result.png', { type: 'image/png' });

                            if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
                                await navigator.share({
                                    title: 'Student Result',
                                    text: 'Student result',
                                    files: [file]
                                });
                            } else {
                                const imageUrl = URL.createObjectURL(blob);
                                const link = document.createElement('a');
                                link.href = imageUrl;
                                link.download = safeName + '_result.png';
                                document.body.appendChild(link);
                                link.click();
                                link.remove();
                                setTimeout(() => URL.revokeObjectURL(imageUrl), 1500);
                                alert('Result image downloaded. You can now share it on WhatsApp or any other app.');
                            }
                        } catch (error) {
                            if (error.name !== 'AbortError') {
                                console.error('Result sharing failed:', error);
                                alert('Could not share this result. Please try again.');
                            }
                        } finally {
                            shareButton.disabled = false;
                            shareButton.innerHTML = originalLabel;
                        }
                    });

                    actionRow.appendChild(shareButton);
                    resultItem.appendChild(actionRow);
                    bulkPrintContainer.appendChild(resultItem);
                });
            } else {
                bulkPrintBtn.classList.add('hidden');
                bulkPrintContainer.innerHTML = '<p style="margin-top: 2rem; color: var(--text-muted); font-size: 1.1rem;">No saved results found for this search/class.</p>';
            }
        }

        selectClassBulk.addEventListener('change', renderBulkPrint);
        if (searchNameBulk) searchNameBulk.addEventListener('input', renderBulkPrint);
        if (searchParentBulk) searchParentBulk.addEventListener('input', renderBulkPrint);

        bulkPrintBtn.addEventListener('click', () => {
            window.print();
        });
    }

    // Generate Results navigation dropdown: switch views inside this same tab.
    const generateActionsTrigger = document.getElementById('tabGenerateBtn');
    const generateActionsMenu = document.getElementById('navGenerateMenu');
    const generateActionsDropdown = document.getElementById('navGenerateDropdown');
    const generateAdmitCardBtn = document.getElementById('generateAdmitCardBtn');
    const generateWholeClassAdmitBtn = document.getElementById('generateWholeClassAdmitBtn');
    const admitCardView = document.getElementById('admitCardView');
    const admitClassSelect = document.getElementById('admitClassSelect');
    const admitStudentSelect = document.getElementById('admitStudentSelect');
    const admitStudentPreview = document.getElementById('admitStudentPreview');
    const admitStudentPreviewText = document.getElementById('admitStudentPreviewText');
    let selectedAdmitStudent = null;

    const normalizeAdmitClass = value => {
        const raw = String(value || '').split(/[\/\-]/)[0].trim().toUpperCase().replace(/\s+/g, ' ');
        const base = raw.replace(/\s+[A-Z]$/, '');
        const normalized = normalizeClassValue(base);
        if (normalized === 'LKG' || normalized === 'NUR' || normalized === 'NURSERY') return 'LKG';
        return normalized;
    };
    const admitClassLabel = cls => cls === 'LKG' ? 'NURSERY / LKG' : cls;

    function refreshAdmitClassOptions() {
        if (!admitClassSelect) return;
        const studentsList = (typeof getDb === 'function' ? getDb() : currentDbState) || [];
        const classes = [...new Set(studentsList.filter(s=>!s.academicCompleted).map(s => normalizeAdmitClass(s.classSection)).filter(Boolean))];
        const classOrder = ['PG','LKG','UKG','1ST','2ND','3RD','4TH','5TH','6TH','7TH','8TH','9TH','10TH'];
        classes.sort((a,b) => {
            const ai = classOrder.indexOf(a), bi = classOrder.indexOf(b);
            if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
            return a.localeCompare(b, undefined, {numeric:true,sensitivity:'base'});
        });
        const previous = admitClassSelect.value;
        admitClassSelect.innerHTML = '<option value="">-- Choose Class --</option>';
        classes.forEach(cls => {
            const opt = document.createElement('option');
            opt.value = cls;
            opt.textContent = admitClassLabel(cls);
            admitClassSelect.appendChild(opt);
        });
        if (classes.includes(previous)) admitClassSelect.value = previous;
    }

    function showAdmitCardView() {
        setActiveSidebarNav('navShowAdmitCardBtn');
        document.getElementById('generateView')?.classList.add('hidden');
        document.getElementById('manageView')?.classList.add('hidden');
        document.getElementById('savedView')?.classList.add('hidden');
        document.getElementById('savedAdmitView')?.classList.add('hidden');
        document.getElementById('feeManagerView')?.classList.add('hidden');
        admitCardView?.classList.remove('hidden');
        document.getElementById('resultCard')?.classList.add('hidden');
        const bulk = document.getElementById('bulkPrintContainer');
        if (bulk) bulk.innerHTML = '';
        const appContainer = document.querySelector('#mainAppWrapper .app-container');
        if (appContainer) appContainer.classList.remove('has-results');
        refreshAdmitClassOptions();
        if (admitStudentSelect) {
            admitStudentSelect.innerHTML = '<option value="">-- Choose Student --</option>';
            admitStudentSelect.disabled = true;
        }
        selectedAdmitStudent = null;
        admitStudentPreview?.classList.add('hidden');
        if (generateAdmitCardBtn) generateAdmitCardBtn.disabled = true;
        if (generateWholeClassAdmitBtn) generateWholeClassAdmitBtn.disabled = true;
    }

    if (generateActionsTrigger && generateActionsMenu) {
        generateActionsTrigger.addEventListener('click', () => {
            const isOpen = !generateActionsMenu.classList.contains('hidden');
            generateActionsMenu.classList.toggle('hidden', isOpen);
            generateActionsTrigger.setAttribute('aria-expanded', String(!isOpen));
        });
        document.addEventListener('click', event => {
            if (generateActionsDropdown && !generateActionsDropdown.contains(event.target)) {
                generateActionsMenu.classList.add('hidden');
                generateActionsTrigger.setAttribute('aria-expanded', 'false');
            }
        });
    }
    document.getElementById('navShowAdmitCardBtn')?.addEventListener('click', () => {
        generateActionsMenu?.classList.add('hidden');
        generateActionsTrigger?.setAttribute('aria-expanded', 'false');
        showAdmitCardView();
    });

    function getAdmitClassStudents(cls) {
        const normalizedCls = normalizeAdmitClass(cls);
        const studentsList = (typeof getDb === 'function' ? getDb() : currentDbState) || [];
        const seenIds = new Set();
        return studentsList.filter(s => {
            if (s.academicCompleted || !normalizedCls || normalizeAdmitClass(s.classSection) !== normalizedCls) return false;
            const idKey = String(s.id ?? '');
            if (idKey && seenIds.has(idKey)) return false;
            if (idKey) seenIds.add(idKey);
            return true;
        }).sort((a,b) => (a.studentName || '').localeCompare(b.studentName || '', undefined, {sensitivity:'base'}));
    }

    function populateAdmitStudentOptions(cls, preserveValue = '') {
        if (!admitStudentSelect) return;
        const savedAdmitKeys = new Set(
            readSavedAdmits().map(r => [
                String(r.name || '').trim().toUpperCase(),
                normalizeAdmitClass(r.className)
            ].join('||'))
        );
        // Include ALL students in the selected class (both Pending and Generated results).
        const students = getAdmitClassStudents(cls);
        admitStudentSelect.innerHTML = '<option value="">-- Choose Student --</option>';
        students.forEach((student, idx) => {
            const opt = document.createElement('option');
            opt.value = String(student.id);
            const admitKey = [
                String(student.studentName || '').trim().toUpperCase(),
                normalizeAdmitClass(student.classSection)
            ].join('||');
            const isDone = savedAdmitKeys.has(admitKey);
            const status = isDone ? '✅ Done' : '⏳ Pending';
            opt.textContent = `${idx + 1}. ${student.studentName || 'Unnamed Student'} - ${status}`;
            opt.style.color = isDone ? 'green' : 'red';
            admitStudentSelect.appendChild(opt);
        });
        admitStudentSelect.disabled = students.length === 0;
        if (preserveValue && students.some(s => String(s.id) === String(preserveValue))) {
            admitStudentSelect.value = String(preserveValue);
        }
    }

    admitClassSelect?.addEventListener('change', () => {
        populateAdmitStudentOptions(admitClassSelect.value);
        selectedAdmitStudent = null;
        admitStudentPreview?.classList.add('hidden');
        if (generateAdmitCardBtn) generateAdmitCardBtn.disabled = true;
        if (generateWholeClassAdmitBtn) {
            const count = getAdmitClassStudents(admitClassSelect.value).length;
            generateWholeClassAdmitBtn.disabled = count === 0;
            generateWholeClassAdmitBtn.innerHTML = count
                ? `<i class="ph ph-users-three"></i> Generate for Whole Class (${count})`
                : `<i class="ph ph-users-three"></i> Generate for Whole Class`;
        }
    });
    admitStudentSelect?.addEventListener('change', () => {
        selectedAdmitStudent = (currentDbState || []).find(s => String(s.id) === admitStudentSelect.value) || null;
        if (!selectedAdmitStudent) {
            admitStudentPreview?.classList.add('hidden');
            if (generateAdmitCardBtn) generateAdmitCardBtn.disabled = true;
            return;
        }
        if (admitStudentPreviewText) admitStudentPreviewText.textContent =
            [selectedAdmitStudent.studentName, 'Class: ' + (selectedAdmitStudent.classSection || ''), "Father: " + (selectedAdmitStudent.fatherName || ''), "Mother: " + (selectedAdmitStudent.motherName || ''), "DOB: " + (selectedAdmitStudent.dob || ''), "PAN/PEN: " + (selectedAdmitStudent.panId || selectedAdmitStudent.studentPen || 'NA')].join('  |  ');
        admitStudentPreview?.classList.remove('hidden');
        if (generateAdmitCardBtn) generateAdmitCardBtn.disabled = false;
    });

    function ensureAllStudentsAdmitCardNumbers(list, persist = false) {
        if (!Array.isArray(list) || !list.length) return false;
        const used = new Set(
            list.map(s => String(s?.admitCardNo || '').trim()).filter(Boolean)
        );
        let changed = false;
        list.forEach(s => {
            if (!s || String(s.admitCardNo || '').trim()) return;
            let code = '';
            do {
                code = String(Math.floor(100000 + Math.random() * 900000));
            } while (used.has(code));
            used.add(code);
            s.admitCardNo = code;
            changed = true;
        });
        if (changed && persist && typeof saveDb === 'function') {
            saveDb(list);
        }
        return changed;
    }

    const admitClassTemplatesKey = () => 'resultForgeAdmitClassTemplates_' + (sessionStorage.getItem('currentUser') || 'default');
    function readAdmitClassTemplates() {
        try {
            const parsed = JSON.parse(schoolState.getItem(admitClassTemplatesKey()) || '{}');
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (_) {
            return {};
        }
    }
    function getAdmitClassTemplate(cls) {
        const key = normalizeAdmitClass(cls);
        if (!key) return null;
        return readAdmitClassTemplates()[key] || null;
    }
    function saveAdmitClassTemplate(cls, data) {
        const key = normalizeAdmitClass(cls);
        if (!key) return;
        const all = readAdmitClassTemplates();
        all[key] = data;
        try { schoolState.setItem(admitClassTemplatesKey(), JSON.stringify(all)); } catch (_) {}
    }
    function clearAdmitClassTemplate(cls) {
        const key = normalizeAdmitClass(cls);
        if (!key) return;
        const all = readAdmitClassTemplates();
        delete all[key];
        try { schoolState.setItem(admitClassTemplatesKey(), JSON.stringify(all)); } catch (_) {}
    }

    // Admit-card setup form with an editable date sheet (supports single student & whole-class bulk mode).
    function openAdmitCardSetupModal({ student = null, bulkStudents = null } = {}) {
        const isBulkMode = Array.isArray(bulkStudents) && bulkStudents.length > 0;
        if (!isBulkMode && !student) {
            alert('Please select a class and student from the database first.');
            return;
        }
        const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
        const refClass = isBulkMode ? (admitClassSelect?.value || bulkStudents[0].classSection) : student.classSection;
        ensureAllStudentsAdmitCardNumbers(currentDbState, sessionStorage.getItem('currentUser') !== 'demo@school.com');
        const classTemplate = getAdmitClassTemplate(refClass);
        const defaultExam = safe(classTemplate?.examName || 'ANNUAL EXAMINATION');
        const defaultSession = safe(classTemplate?.session ?? (document.getElementById('sessionYear')?.value || ''));
        const defaultStartDate = safe(classTemplate?.startDate || '');
        const defaultEndDate = safe(classTemplate?.endDate || '');
        const defaultCentre = safe(classTemplate?.centre || '');
        const defaultReporting = safe(classTemplate?.reporting || '');
        const templateRows = Array.isArray(classTemplate?.schedule) && classTemplate.schedule.length
            ? classTemplate.schedule
            : [['', '', '', ''], ['', '', '', ''], ['', '', '', '']];

        const studentName = isBulkMode ? '' : safe(student.studentName);
        const className = safe(isBulkMode ? admitClassLabel(normalizeAdmitClass(refClass)) : student.classSection);
        const fatherName = isBulkMode ? '' : safe(student.fatherName);
        const motherName = isBulkMode ? '' : safe(student.motherName);
        const dob = isBulkMode ? '' : safe(student.dob);
        const panId = isBulkMode ? '' : safe(student.panId || student.studentPen || 'NA');
        const defaultAdmitNo = isBulkMode ? '' : safe(student.admitCardNo || '');

        const classStudents = isBulkMode ? bulkStudents : getAdmitClassStudents(admitClassSelect?.value || student.classSection);
        const currentStudentIdx = isBulkMode ? -1 : classStudents.findIndex(s => String(s.id) === String(student.id));
        const hasPrevStudent = !isBulkMode && currentStudentIdx > 0;
        const hasNextStudent = !isBulkMode && currentStudentIdx !== -1 && currentStudentIdx < classStudents.length - 1;

        document.getElementById('admitCardSetupModal')?.remove();
        const modal = document.createElement('div');
        modal.id = 'admitCardSetupModal';
        modal.innerHTML = `
            <style>
            #admitCardSetupModal{position:fixed;inset:0;z-index:10050;background:rgba(15,23,42,.72);display:flex;align-items:center;justify-content:center;padding:18px;overflow:auto}
            #admitCardSetupModal .ac-dialog{background:#fff;color:#172033;width:min(900px,100%);max-height:94vh;overflow:auto;border-radius:16px;padding:24px;box-shadow:0 20px 60px #0005}
            #admitCardSetupModal h2{margin:0 0 6px;color:#183b68}#admitCardSetupModal .ac-muted{color:#64748b;font-size:13px;margin:0 0 18px}
            #admitCardSetupModal .ac-template-banner{background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;border-radius:10px;padding:10px 14px;font-size:13px;font-weight:600;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
            #admitCardSetupModal .ac-bulk-banner{background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;border-radius:10px;padding:11px 14px;font-size:13px;font-weight:600;margin-bottom:14px}
            #admitCardSetupModal .ac-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
            #admitCardSetupModal label{display:block;font-size:12px;font-weight:700;margin-bottom:5px;color:#334155}
            #admitCardSetupModal input{width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box;color:#172033;background:#fff}
            #admitCardSetupModal .ac-section{margin:20px 0 10px;border-bottom:1px solid #dbe3ee;padding-bottom:7px;color:#183b68}
            #admitCardSetupModal .ac-date-row{display:grid;grid-template-columns:1.3fr 1fr 1fr 1fr 40px;gap:8px;margin:8px 0}
            #admitCardSetupModal button{border:0;border-radius:8px;padding:10px 14px;cursor:pointer;font-weight:700}
            #admitCardSetupModal .ac-primary{background:#183b68;color:white}#admitCardSetupModal .ac-light{background:#e8eef6;color:#183b68}
            #admitCardSetupModal .ac-actions{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:22px}
            #admitCardSetupModal .ac-nav-group,#admitCardSetupModal .ac-action-group{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
            #admitCardSetupModal button:disabled{opacity:.45;cursor:not-allowed}
            @media(max-width:650px){#admitCardSetupModal .ac-grid{grid-template-columns:1fr}#admitCardSetupModal .ac-date-row{grid-template-columns:1fr 1fr}#admitCardSetupModal .ac-date-row input:first-child{grid-column:span 2}}
            </style>
            <div class="ac-dialog" role="dialog" aria-modal="true" aria-labelledby="acFormTitle">
              <h2 id="acFormTitle">${isBulkMode ? `Generate Admit Cards — Whole Class (${bulkStudents.length} Students)` : 'Generate Student Admit Card'}</h2>
              <p class="ac-muted">${isBulkMode ? 'Fill the common Exam Details & Date Sheet once. Admit Cards for every student in this class will be created and saved in their Class Folder.' : 'Student details are pre-filled. Exam details &amp; Date Sheet are saved automatically per class so you only set them once.'}</p>
              ${isBulkMode ? `<div class="ac-bulk-banner">All <strong>${bulkStudents.length} students</strong> in <strong>${className}</strong> will automatically get their own Name, Father's Name, Mother's Name, DOB, PAN/PEN &amp; permanent Admit Card No.</div>` : ''}
              ${classTemplate ? `<div class="ac-template-banner" id="acTemplateBanner"><span>✓ Loaded saved Date Sheet &amp; Exam Details for ${safe(admitClassLabel(normalizeAdmitClass(refClass)))}</span><button type="button" id="acClearTemplate" class="ac-light" style="padding:6px 10px;font-size:12px;">Reset Class Template</button></div>` : ''}
              <div class="ac-grid">
                ${isBulkMode ? `<div style="display:none;"><input id="acClass" value="${safe(refClass)}"></div>` : `
                <div><label>Student Name</label><input id="acStudentName" value="${studentName}"></div>
                <div><label>Class / Section</label><input id="acClass" value="${className}"></div>
                <div><label>Father's Name</label><input id="acFather" value="${fatherName}"></div>
                <div><label>Mother's Name</label><input id="acMother" value="${motherName}"></div>
                <div><label>Date of Birth</label><input id="acDob" value="${dob}"></div>
                <div><label>PAN / PEN ID</label><input id="acPan" value="${panId}"></div>`}
                <div><label>Examination Name</label><input id="acExam" value="${defaultExam}"></div>
                <div><label>Academic Session</label><input id="acSession" value="${defaultSession}"></div>
                <div><label>Exam Start Date</label><input id="acStartDate" type="date" value="${defaultStartDate}"></div>
                <div><label>Exam End Date</label><input id="acEndDate" type="date" value="${defaultEndDate}"></div>
                <div><label>Exam Centre / Room</label><input id="acCentre" placeholder="School campus / Room no." value="${defaultCentre}"></div>
                <div><label>Reporting Time</label><input id="acReporting" type="time" value="${defaultReporting}"></div>
                ${isBulkMode ? '' : `
                <div><label>Student Photo (optional)</label><input id="acPhoto" type="file" accept="image/*"></div>
                <div><label>Admit Card No.</label><input id="acNumber" value="${defaultAdmitNo}" placeholder="Auto-generated permanent no."></div>`}
              </div>
              <h3 class="ac-section">Examination Date Sheet</h3>
              <p class="ac-muted">Add each subject with its exam date, time and room. This date sheet will print directly below the student's details.</p>
              <div id="acDateRows">
                ${templateRows.map(r => `<div class="ac-date-row"><input aria-label="Subject" placeholder="Subject" value="${safe(r[0] || '')}"><input aria-label="Exam date" type="date" value="${safe(r[1] || '')}"><input aria-label="Time" placeholder="Time" value="${safe(r[2] || '')}"><input aria-label="Room" placeholder="Room" value="${safe(r[3] || '')}"><button type="button" class="ac-light ac-remove-row" title="Remove row">×</button></div>`).join('')}
              </div>
              <button type="button" id="acAddDateRow" class="ac-light">+ Add Date Sheet Row</button>
              <div class="ac-actions">
                <div class="ac-nav-group">
                  ${isBulkMode ? '' : `
                  <button type="button" id="acPrevStudent" class="ac-light" ${hasPrevStudent ? '' : 'disabled'}>← Previous Student</button>
                  ${currentStudentIdx !== -1 ? `<span class="ac-muted" style="margin:0 4px;font-weight:700;">${currentStudentIdx + 1} / ${classStudents.length}</span>` : ''}
                  <button type="button" id="acNextStudent" class="ac-light" ${hasNextStudent ? '' : 'disabled'}>Next Student →</button>`}
                </div>
                <div class="ac-action-group">
                  <button type="button" id="acCancel" class="ac-light">Cancel</button>
                  <button type="button" id="acSave" class="ac-light">${isBulkMode ? `Save All (${bulkStudents.length})` : 'Save Admit Card'}</button>
                  <button type="button" id="acGenerate" class="ac-primary">${isBulkMode ? `Generate &amp; Print All (${bulkStudents.length})` : 'Generate &amp; Print Admit Card'}</button>
                </div>
              </div>
            </div>`;
        document.body.appendChild(modal);

        const rows = modal.querySelector('#acDateRows');
        modal.querySelector('#acClearTemplate')?.addEventListener('click', () => {
            clearAdmitClassTemplate(refClass);
            modal.querySelector('#acTemplateBanner')?.remove();
            modal.querySelector('#acExam').value = 'ANNUAL EXAMINATION';
            modal.querySelector('#acStartDate').value = '';
            modal.querySelector('#acEndDate').value = '';
            modal.querySelector('#acCentre').value = '';
            modal.querySelector('#acReporting').value = '';
            rows.innerHTML = [1, 2, 3].map(() => '<div class="ac-date-row"><input aria-label="Subject" placeholder="Subject"><input aria-label="Exam date" type="date"><input aria-label="Time" placeholder="Time"><input aria-label="Room" placeholder="Room"><button type="button" class="ac-light ac-remove-row" title="Remove row">×</button></div>').join('');
        });
        modal.querySelector('#acAddDateRow').addEventListener('click', () => {
            const row = document.createElement('div');
            row.className = 'ac-date-row';
            row.innerHTML = '<input aria-label="Subject" placeholder="Subject"><input aria-label="Exam date" type="date"><input aria-label="Time" placeholder="Time"><input aria-label="Room" placeholder="Room"><button type="button" class="ac-light ac-remove-row" title="Remove row">×</button>';
            rows.appendChild(row);
        });
        rows.addEventListener('click', event => {
            if (event.target.classList.contains('ac-remove-row') && rows.children.length > 1) event.target.closest('.ac-date-row').remove();
        });
        modal.querySelector('#acCancel').addEventListener('click', () => modal.remove());
        modal.addEventListener('click', event => { if (event.target === modal) modal.remove(); });
        if (!isBulkMode) {
            const switchAdmitStudent = offset => {
                const target = classStudents[currentStudentIdx + offset];
                if (!target) return;
                const currentSchedule = [...rows.querySelectorAll('.ac-date-row')].map(row => [...row.querySelectorAll('input')].map(input => input.value.trim())).filter(row => row.some(Boolean));
                if (currentSchedule.length) {
                    saveAdmitClassTemplate((modal.querySelector('#acClass')?.value || student.classSection).trim(), {
                        examName: (modal.querySelector('#acExam')?.value || '').trim(),
                        session: (modal.querySelector('#acSession')?.value || '').trim(),
                        startDate: (modal.querySelector('#acStartDate')?.value || '').trim(),
                        endDate: (modal.querySelector('#acEndDate')?.value || '').trim(),
                        centre: (modal.querySelector('#acCentre')?.value || '').trim(),
                        reporting: (modal.querySelector('#acReporting')?.value || '').trim(),
                        schedule: currentSchedule
                    });
                }
                selectedAdmitStudent = target;
                if (admitStudentSelect) {
                    admitStudentSelect.value = String(target.id);
                    admitStudentSelect.dispatchEvent(new Event('change'));
                }
                openAdmitCardSetupModal({ student: target });
            };
            modal.querySelector('#acPrevStudent')?.addEventListener('click', () => switchAdmitStudent(-1));
            modal.querySelector('#acNextStudent')?.addEventListener('click', () => switchAdmitStudent(1));
        }

        const handleAdmitAction = async saveOnly => {
            const value = id => (modal.querySelector('#' + id)?.value || '').trim();
            const readInstField = id => {
                const el = document.getElementById(id);
                if (el && el.value && el.value.trim()) return el.value.trim();
                const user = sessionStorage.getItem('currentUser');
                if (user) {
                    const saved = localStorage.getItem(`${id}_${user}`);
                    if (saved && saved.trim()) return saved.trim();
                }
                return '';
            };
            const escapeHtml = val => String(val ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
            const schedule = [...rows.querySelectorAll('.ac-date-row')].map(row => [...row.querySelectorAll('input')].map(input => input.value.trim())).filter(row => row.some(Boolean));
            if ((!isBulkMode && !value('acStudentName')) || !value('acClass') || !value('acExam')) {
                alert('Please enter student name, class and examination name.');
                return;
            }
            if((!isBulkMode&&!validDateField(modal.querySelector('#acDob'))) ||
                [...modal.querySelectorAll('input[type=date]')].some(el=>!el.validity.valid) ||
                (value('acStartDate') && value('acEndDate') && value('acStartDate')>value('acEndDate'))){
                alert('Enter valid calendar dates in chronological order.');
                return;
            }
            if (!schedule.length) {
                alert('Please add at least one date sheet entry.');
                return;
            }

            if (!isBulkMode) {
                const enteredAdmitNo = value('acNumber');
                if (enteredAdmitNo && student.admitCardNo !== enteredAdmitNo) {
                    const dbList = structuredClone(getDb());
                    const targetRow = dbList.find(s => String(s.id) === String(student.id));
                    if (!targetRow) { alert('Student records changed. Reopen the admit card.'); return; }
                    targetRow.admitCardNo = enteredAdmitNo;
                    if (sessionStorage.getItem('currentUser') !== 'demo@school.com') {
                        // Admission numbers belong to the roster. Do not publish a card
                        // with a number the server rejected (duplicate or stale update).
                        const controls=[...modal.querySelectorAll('input,button')].filter(el=>!el.disabled);
                        controls.forEach(el=>el.disabled=true);
                        let accepted;
                        try { accepted=await saveDb(dbList); }
                        finally { controls.forEach(el=>el.disabled=false); }
                        if(!accepted || !modal.isConnected)return;
                        student=getDb().find(s=>String(s.id)===String(student.id));
                        if(!student || student.admitCardNo!==enteredAdmitNo){alert('Admission number changed. Reopen the admit card.');return;}
                    } else {
                        student.admitCardNo=enteredAdmitNo;
                    }
                }
            }

            saveAdmitClassTemplate(value('acClass'), {
                examName: value('acExam'),
                session: value('acSession'),
                startDate: value('acStartDate'),
                endDate: value('acEndDate'),
                centre: value('acCentre'),
                reporting: value('acReporting'),
                schedule
            });

            const activeUser = sessionStorage.getItem('currentUser');
            const schoolName = readInstField('instName') || 'SCHOOL NAME';
            const tagline = readInstField('instTagline');
            const schoolAddress=readInstField('instAddress');
            const affiliation = readInstField('instAffiliation');
            const board = readInstField('boardSelect');
            const logoEl = document.querySelector('#resultCard .school-logo');
            const logoAttr = logoEl ? (logoEl.getAttribute('src') || '').trim() : '';
            const savedLogo = activeUser ? (localStorage.getItem(`logoImg_${activeUser}`) || '') : '';
            const logo = (logoAttr && logoEl.style.display !== 'none' ? logoEl.src : '') || savedLogo;
            const mixBlendLogo = activeUser ? localStorage.getItem(`removeLogoBgBtn_${activeUser}`) === 'true' : false;
            const principalSig = activeUser ? (localStorage.getItem(`principalSig_${activeUser}`) || '') : '';
            const dateRows = schedule.map((r,index) => '<tr><td>'+(index+1)+'</td><td>'+escapeHtml(r[0] || '—')+'</td><td>'+escapeHtml(r[1] || '—')+'</td><td>'+escapeHtml(r[2] || '—')+'</td><td>'+escapeHtml(r[3] || value('acCentre') || '—')+'</td></tr>').join('');

            const buildSingleAdmitHtml = (info, photoData) => `<!doctype html><html><head><meta charset="utf-8"><title>Admit Card - ${escapeHtml(info.name)}</title>
                <style>
                @page{size:A4;margin:0}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#172033;margin:0;padding:10mm;background:#fff}
                .card{border:2px solid #183b68;padding:15px;min-height:270mm}.header{display:flex;align-items:center;gap:14px;border-bottom:3px double #183b68;padding-bottom:12px;text-align:center}
                .logo{width:78px;height:78px;object-fit:contain;${mixBlendLogo ? 'mix-blend-mode:multiply;' : ''}}.school{flex:1}.school h1{font-size:23px;margin:0 0 5px;text-transform:uppercase;color:#183b68}.school p{margin:3px;font-size:11px}
                .heading{text-align:center;margin:14px 0}.heading h2{display:inline-block;margin:0;padding:7px 30px;background:#183b68;color:white;font-size:18px;letter-spacing:1px}
                .session{text-align:center;font-weight:bold;margin-top:7px;font-size:13px}.student{display:flex;gap:15px;margin-top:15px}.details{flex:1}.photo{width:105px;height:125px;border:1px solid #64748b;object-fit:cover;display:flex;align-items:center;justify-content:center;color:#64748b;font-size:11px;text-align:center}
                table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #8290a4;padding:7px 8px;font-size:11px;text-align:left}th{background:#eaf0f7;color:#183b68}
                .details td:first-child{font-weight:bold;background:#f1f5f9;width:28%}.section-title{font-size:14px;color:#183b68;border-bottom:1px solid #183b68;padding-bottom:5px;margin:17px 0 5px}
                .instructions{font-size:10px;line-height:1.5;margin-top:12px}.signatures{display:flex;justify-content:space-between;align-items:flex-end;margin-top:36px;font-size:11px;text-align:center}.signatures .sig-item{width:175px;display:flex;flex-direction:column;align-items:center}.signatures .sig-item span{border-top:1px solid #334155;padding-top:6px;width:100%;display:block}.signatures .principal-sig-img{max-height:46px;max-width:150px;object-fit:contain;margin-bottom:4px;mix-blend-mode:multiply}
                @media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
                </style></head><body><main class="card">
                <header class="header">${logo ? '<img class="logo" src="'+escapeHtml(logo)+'">' : ''}
                <div class="school"><h1>${escapeHtml(schoolName)}</h1><p>${escapeHtml(tagline)}</p>${schoolAddress?'<p>'+escapeHtml(schoolAddress)+'</p>':''}<p>${escapeHtml(board === 'none' ? '' : board)} ${affiliation ? ' | Affiliation No.: '+escapeHtml(affiliation) : ''}</p></div></header>
                <div class="heading"><h2>ADMIT CARD</h2><div class="session">${escapeHtml(value('acExam'))} — SESSION ${escapeHtml(value('acSession') || '—')}</div></div>
                <section class="student"><div class="details"><table>
                <tr><td>Student Name</td><td>${escapeHtml(info.name)}</td><td>Admit Card No.</td><td>${escapeHtml(info.admitCardNo || '—')}</td></tr>
                <tr><td>Father's Name</td><td>${escapeHtml(info.fatherName || '—')}</td><td>Mother's Name</td><td>${escapeHtml(info.motherName || '—')}</td></tr>
                <tr><td>Class / Section</td><td>${escapeHtml(info.className)}</td><td>Date of Birth</td><td>${escapeHtml(info.dob || '—')}</td></tr>
                <tr><td>PAN / PEN ID</td><td colspan="3">${escapeHtml(info.panId || '—')}</td></tr></table></div>
                ${photoData ? '<img class="photo" src="'+photoData+'">' : '<div class="photo">Affix<br>Student Photo</div>'}</section>
                <h3 class="section-title">EXAMINATION DATE SHEET</h3>
                <table><thead><tr><th>S. No.</th><th>Subject</th><th>Date</th><th>Time</th><th>Room / Centre</th></tr></thead><tbody>${dateRows}</tbody></table>
                <p style="font-size:11px;margin:10px 0"><b>Exam Period:</b> ${escapeHtml(value('acStartDate') || '—')} to ${escapeHtml(value('acEndDate') || '—')} &nbsp;&nbsp; <b>Exam Centre:</b> ${escapeHtml(value('acCentre') || '—')} &nbsp;&nbsp; <b>Reporting Time:</b> ${escapeHtml(value('acReporting') || '—')}</p>
                <section class="instructions"><b>IMPORTANT INSTRUCTIONS</b><ol><li>Bring this admit card on every examination day.</li><li>Reach the examination centre before the reporting time.</li><li>Carry only permitted stationery and follow the invigilator's instructions.</li><li>Maintain discipline and do not use unfair means.</li></ol></section>
                <footer class="signatures"><div class="sig-item"><span>Student's Signature</span></div><div class="sig-item"><span>Class Teacher's Signature</span></div><div class="sig-item">${principalSig ? '<img class="principal-sig-img" src="'+escapeHtml(principalSig)+'" alt="Principal Signature">' : ''}<span>Principal's Signature</span></div></footer>
                </main><script>window.onload=()=>{window.focus();window.print();};<\/script></body></html>`;

            const savedKey = savedAdmitKey();
            let saved = [];
            try { saved = JSON.parse(schoolState.getItem(savedKey) || '[]'); if (!Array.isArray(saved)) saved = []; } catch (_) { saved = []; }

            const targetStudents = isBulkMode ? bulkStudents : [{
                id: student.id,
                studentName: value('acStudentName'),
                classSection: value('acClass'),
                fatherName: value('acFather'),
                motherName: value('acMother'),
                dob: value('acDob'),
                panId: value('acPan'),
                admitCardNo: value('acNumber')
            }];

            const finishWithPhoto = async photoData => {
                const createdRecords = [];
                targetStudents.forEach(s => {
                    const info = {
                        name: s.studentName || 'Unnamed Student',
                        className: s.classSection || value('acClass'),
                        fatherName: s.fatherName || '',
                        motherName: s.motherName || '',
                        dob: s.dob || '',
                        panId: s.panId || s.studentPen || 'NA',
                        admitCardNo: s.admitCardNo || ''
                    };
                    const admitDocumentHtml = buildSingleAdmitHtml(info, isBulkMode ? '' : photoData);
                    const newRecord = {
                        studentId:s.id,
                        id: 'AC-' + Date.now() + '-' + Math.random().toString(36).slice(2,7),
                        name: info.name,
                        fatherName: info.fatherName,
                        className: info.className,
                        examName: value('acExam'),
                        session: value('acSession'),
                        admitCardNo: info.admitCardNo,
                        savedAt: new Date().toISOString(),
                        html: admitDocumentHtml
                    };
                    saved = saved.filter(r => !sameAdmitCardIdentity(r,newRecord));
                    saved.push(newRecord);
                    createdRecords.push(newRecord);
                });

                try {
                    schoolState.setItem(savedKey, JSON.stringify(saved));
                    await schoolState.flush();
                    refreshSavedAdmitCards();
                    if (admitClassSelect?.value) populateAdmitStudentOptions(admitClassSelect.value, admitStudentSelect?.value || '');
                } catch (_) {
                    alert('Could not save admit card(s). Check your connection and try again.');
                    return;
                }

                if (saveOnly) {
                    alert(isBulkMode
                        ? `✅ Saved ${createdRecords.length} admit card(s) for ${className}! Open "Saved Admit Cards" to view or print.`
                        : `Admit card saved for ${createdRecords[0].name} (${createdRecords[0].className}).`);
                    modal.remove();
                    return;
                }

                if (isBulkMode) {
                    printSavedAdmitRecords(createdRecords);
                } else {
                    const popup = window.open('', '_blank', 'width=900,height=1100');
                    if (!popup) {
                        alert('Admit card saved, but pop-ups are blocked. Please allow pop-ups to print.');
                        modal.remove();
                        return;
                    }
                    popup.document.write(createdRecords[0].html);
                    popup.document.close();
                }
                modal.remove();
            };

            const photoFile = isBulkMode ? null : modal.querySelector('#acPhoto')?.files?.[0];
            if (photoFile) {
                const reader = new FileReader();
                reader.onload = () => finishWithPhoto(reader.result);
                reader.onerror = () => alert('Could not read the selected photo.');
                reader.readAsDataURL(photoFile);
            } else {
                finishWithPhoto('');
            }
        };

        modal.querySelector('#acSave').addEventListener('click', () => handleAdmitAction(true));
        modal.querySelector('#acGenerate').addEventListener('click', () => handleAdmitAction(false));
    }

    if (generateAdmitCardBtn) {
        generateAdmitCardBtn.addEventListener('click', () => {
            generateActionsMenu?.classList.add('hidden');
            generateActionsTrigger?.setAttribute('aria-expanded', 'false');
            openAdmitCardSetupModal({ student: selectedAdmitStudent });
        });
    }
    if (generateWholeClassAdmitBtn) {
        generateWholeClassAdmitBtn.addEventListener('click', () => {
            generateActionsMenu?.classList.add('hidden');
            generateActionsTrigger?.setAttribute('aria-expanded', 'false');
            const cls = admitClassSelect?.value || '';
            const bulkStudents = getAdmitClassStudents(cls);
            if (!bulkStudents.length) {
                alert('Please select a class with students first.');
                return;
            }
            openAdmitCardSetupModal({ bulkStudents });
        });
    }

    // ---------------- FEE MANAGEMENT (CLASS FOLDERS & PER-STUDENT LEDGER) ---------------- //
    let activeFeeClassKey = null;
    let feeSaveTimer = null,feeSaveVersion=null;
    function schoolYearStart(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'numeric'}).formatToParts(new Date());return Number(parts.find(x=>x.type==='year').value)-(Number(parts.find(x=>x.type==='month').value)<window.rfCalendar.month?1:0);}
    let currentFeeYear=schoolYearStart(),selectedFeeYear=currentFeeYear;
    let feeLedgerPaidTotals = new Map(),feeHistoryRows=[],archivedFeeRows=[];
    const archivedFeeKey='__ARCHIVED_FEES__',unknownHistoricalClass='__UNKNOWN_HISTORICAL_CLASS__';
    const feeGroupKey=s=>normalizeAdmitClass(s.classSection)||(historicalFeeView()?unknownHistoricalClass:'UNASSIGNED');
    const feeGroupLabel=key=>key===unknownHistoricalClass?'Unknown historical class':admitClassLabel(key);
    const feeSummaryAmount=(amount,unknown)=>unknown?(amount?formatRupee(amount)+' known + unknown':'Not recorded'):formatRupee(amount);
    const historicalFeeView=()=>selectedFeeYear!==currentFeeYear;
    const getFeeRoster=()=>historicalFeeView()?feeHistoryRows.map(item=>{
        const student=getDb().find(s=>String(s.id)===String(item.student_id));
        return student?{...student,classSection:item.historical_class||'',feeAmount:item.historical_fee_known?Number(item.base_fee):null,historicalAdmission:item.historical_fee_known?Number(item.admission_fee):null,historicalFeeKnown:item.historical_fee_known,historicalNew:item.new_admission,feeDiscount:item.historical_fee_known?Number(item.legacy_discount):0}:null;
    }).filter(Boolean):getDb().filter(s=>!s.academicCompleted);
    const getFeeMembers=cls=>getFeeRoster().filter(s=>feeGroupKey(s)===cls).sort((a,b)=>String(a.studentName).localeCompare(String(b.studentName)));
    function updateFeeYearOptions(years=[currentFeeYear]){
        const select=document.getElementById('feeRegisterYear');
        select.replaceChildren(...[...new Set([currentFeeYear,...years])].map(y=>new Option(y+'-'+(Number(y)+1)+(y===currentFeeYear?' (current)':''),String(y))));
        select.value=String(selectedFeeYear);
        document.getElementById('feeSessionHint').textContent=historicalFeeView()?'Previous session · saved class and fee settings; payment history remains available.':'Current session · admission fee applies only to new admissions.';
    }

    let feeClassLateRules=[];
    let feeLedgerTotalsRequest = null;
    let feeLedgerTotalsRequestVersion = 0;
    const feePaymentSeenKey = () => 'resultForgeFeePaymentSeen_' + (sessionStorage.getItem('currentUser') || 'default');
    function readFeePaymentSeen() {
        try {
            const value = JSON.parse(localStorage.getItem(feePaymentSeenKey()) || '{}');
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        } catch (_) { return {}; }
    }
    function markFeePaymentSeen(studentId, latestPaymentId) {
        if (!latestPaymentId) return;
        const seen = readFeePaymentSeen();
        seen[String(studentId)] = String(latestPaymentId);
        try { localStorage.setItem(feePaymentSeenKey(), JSON.stringify(seen)); } catch (_) {}
    }
    function hasUnopenedFeePayment(studentId, latestPaymentId) {
        const n=feeLedgerPaidTotals.get(String(studentId))?.unread;if(n!=null)return n>0;
        if (!latestPaymentId) return false;
        return String(readFeePaymentSeen()[String(studentId)] || '') !== String(latestPaymentId);
    }
    window.markFeePaymentSeen = markFeePaymentSeen;
    function classPaymentSignature(members) {
        return members.map(student => {
            const latestId = feeLedgerPaidTotals.get(String(student.id))?.latestPaymentId;
            return latestId ? String(student.id) + ':' + String(latestId) : '';
        }).filter(Boolean).sort().join('|');
    }
    const feeClassSeenKey = () => 'resultForgeFeeClassSeen_' + (sessionStorage.getItem('currentUser') || 'default');
    function readFeeClassSeen() {
        try {
            const value = JSON.parse(localStorage.getItem(feeClassSeenKey()) || '{}');
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        } catch (_) { return {}; }
    }
    function markFeeClassSeen(clsKey, signature) {
        if (!signature) return;
        const seen = readFeeClassSeen();
        seen[String(clsKey)] = signature;
        try { localStorage.setItem(feeClassSeenKey(), JSON.stringify(seen)); } catch (_) {}
    }
    if (!document.getElementById('feePaymentUnreadStyles')) {
        const style = document.createElement('style');
        style.id = 'feePaymentUnreadStyles';
        style.textContent = '@keyframes feePaymentPulse{0%,100%{background-color:rgba(34,197,94,.05);box-shadow:inset 0 0 0 1px rgba(34,197,94,.12)}50%{background-color:rgba(34,197,94,.24);box-shadow:inset 0 0 0 2px rgba(34,197,94,.45)}}.fee-payment-unread{animation:feePaymentPulse 1.15s ease-in-out infinite!important}.fee-payment-new-badge{display:inline-block;margin-left:7px;padding:2px 7px;border-radius:999px;background:#dcfce7;color:#166534;font-size:10px;font-weight:800;vertical-align:middle}@media(prefers-reduced-motion:reduce){.fee-payment-unread{animation:none!important;background:rgba(34,197,94,.18)!important}}';
        document.head.appendChild(style);
    }
    async function refreshFeeRegisterLedgerTotals(force = false) {
        // A delete can happen while an older summary request is still in flight.
        // Force a new read after mutations and ignore any older response that arrives later.
        if (feeLedgerTotalsRequest && !force) return feeLedgerTotalsRequest;
        const requestVersion = ++feeLedgerTotalsRequestVersion;
        const request = (async () => {
            try {
                const token = sessionStorage.getItem('authToken');
                const response = await fetch('/api/fee-ledger/class-summary?year='+selectedFeeYear, {
                    cache: 'no-store',
                    headers: token ? { Authorization: 'Bearer ' + token } : {}
                });
                if (!response.ok) throw new Error('Unable to refresh fee ledger totals.');
                const payload = await response.json();
                if (requestVersion !== feeLedgerTotalsRequestVersion) return;
                currentFeeYear=Number(payload.currentYear)||currentFeeYear;
                const next = new Map();
                feeHistoryRows=Array.isArray(payload.students)?payload.students:[];
                feeClassLateRules=Array.isArray(payload.classLateRules)?payload.classLateRules:[];window.rfCalendar.setFeeModes(payload.feeModes);
                archivedFeeRows=Array.isArray(payload.archived)?payload.archived:[];
                feeHistoryRows.forEach(item => {
                    next.set(String(item.student_id), { familyId:item.family_id,familyName:item.family_name,carry:Number(item.schoolCarry||0),unread:item.unread,hasLedger:item.has_ledger,openingBalance: parseNonNegNum(item.opening_balance_total), openingAutomatic:!!item.opening_balance_automatic,proration:item.admission_proration||null, payments: parseNonNegNum(item.payments_total), discount: parseNonNegNum(item.discount_total), discountMonths: Array.isArray(item.discount_months) ? item.discount_months : [], lateFee:parseNonNegNum(item.late_fee),latePaid:parseNonNegNum(item.late_payment_total),lateDue:parseNonNegNum(item.late_fee_due),lateMonths:item.late_fee_months||[],lateRules:item.late_fee_rules||[], latestPaymentId: item.latest_payment_id || null });
                });
                updateFeeYearOptions(payload.years);
                feeLedgerPaidTotals = next;
                const totalUnread=feeHistoryRows.reduce((n,r)=>n+(r.unread||0),0),nav=document.getElementById('navShowFeeManagerBtn');
                nav.classList.toggle('fee-payment-unread',totalUnread>0);
                nav.querySelector('.rf-count')?.remove();
                if(totalUnread){const span=document.createElement('span');span.className='rf-count fee-payment-new-badge';span.textContent=totalUnread;nav.append(span);}
                if (activeFeeClassKey && !document.getElementById('feeDetailView')?.classList.contains('hidden')) {
                    renderFeeTable();
                } else if (!document.getElementById('feeFoldersView')?.classList.contains('hidden')) {
                    renderFeeClassFolders(true);
                }
            } catch (err) {
                console.warn('Fee ledger register sync:', err);
            } finally {
                if (requestVersion === feeLedgerTotalsRequestVersion) feeLedgerTotalsRequest = null;
            }
        })();
        feeLedgerTotalsRequest = request;
        return request;
    }
    window.refreshFeeRegisterLedgerTotals = refreshFeeRegisterLedgerTotals;
    const feeClassDefaultsKey = () => 'resultForgeClassFees_' + (sessionStorage.getItem('currentUser') || 'default');
    function readClassFeeDefaults() {
        try {
            const parsed = JSON.parse(schoolState.getItem(feeClassDefaultsKey()) || '{}');
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (_) {
            return {};
        }
    }
    const formatRupee = num => '₹' + (Number(num) || 0).toLocaleString('en-IN');
    const parseNonNegNum = val => {
        const n = Number(val);
        return Number.isFinite(n) && n > 0 ? n : 0;
    };
    function getEffectiveClassFee(clsKey, list = null, defaultsMap = null) {
        const defaults = defaultsMap || readClassFeeDefaults();
        if (Object.prototype.hasOwnProperty.call(defaults, clsKey)) {
            return parseNonNegNum(defaults[clsKey]);
        }
        return 0;
    }
    // Inherit defaults at read time so the next class update can distinguish overrides.
    function ensureClassFeesOnStudents() { return false; }
    const admissionDefault=cls=>parseNonNegNum(schoolState.data.admissionFees?.[cls]);
    const isNewAdmission=student=>historicalFeeView()?!!student.historicalNew:
        student.admissionYearStart===currentFeeYear||(student.academicYearStart==null&&student.newAdmission===true);
    const getStudentFeeValues = (student, classFeeDefault = 0) => {
        const hasCustomFee = student.feeAmount !== undefined && student.feeAmount !== null && student.feeAmount !== '';
        const base = hasCustomFee ? parseNonNegNum(student.feeAmount) : parseNonNegNum(classFeeDefault);
        const admission=historicalFeeView()?parseNonNegNum(student.historicalAdmission):isNewAdmission(student)?admissionDefault(normalizeAdmitClass(student.classSection)):0;
        const ledgerTotals = feeLedgerPaidTotals.get(String(student.id));
        const late=ledgerTotals?.lateFee||0;
        const principal=ledgerTotals?ledgerTotals.openingBalance:base+admission;
        const carry=ledgerTotals?.carry||0;
        const fee=Math.round((principal+late+Math.max(0,carry))*100)/100;
        const discount=ledgerTotals?.hasLedger?ledgerTotals.discount:parseNonNegNum(student.feeDiscount);
        const paid=Math.round(((ledgerTotals?.payments||0)+(ledgerTotals?.latePaid||0))*100)/100;
        const net=Math.max(0,Math.round((fee-discount)*100)/100);
        const remaining=Math.max(0,Math.round((net-paid+Math.min(0,carry))*100)/100);
        return historicalFeeView()&&!student.historicalFeeKnown?{base:null,admission:null,fee:null,discount,paid,net:null,remaining:null,unknownFee:true}:{ base:ledgerTotals?.familyId?principal:base,admission:ledgerTotals?.familyId?0:admission,late,fee, discount, paid, net, remaining };
    };
    function setFeeSaveStatus(msg, isError = false) {
        const el = document.getElementById('feeSaveStatus');
        if (!el) return;
        el.textContent = msg;
        el.style.color = isError ? '#dc2626' : '#059669';
    }
    function scheduleFeeSave() {
        if (sessionStorage.getItem('currentUser') === 'demo@school.com') {
            setFeeSaveStatus('✓ Synced in demo mode');
            return;
        }
        if (feeSaveTimer) clearTimeout(feeSaveTimer);
        setFeeSaveStatus('Saving...');
        feeSaveVersion=currentRosterVersion;
        feeSaveTimer = setTimeout(async () => {
            feeSaveTimer = null;
            if(!await saveDb(getDb(),false,null,feeSaveVersion))return setFeeSaveStatus('Could not save fees. Refresh and retry.',true);
            setFeeSaveStatus('✓ Saved automatically');
            void refreshFeeRegisterLedgerTotals(true);
        }, 650);
    }
    async function flushFeeSave() {
        const expectedVersion=feeSaveTimer?feeSaveVersion:currentRosterVersion;
        if (feeSaveTimer) {
            clearTimeout(feeSaveTimer);
            feeSaveTimer = null;
        }
        if (sessionStorage.getItem('currentUser') === 'demo@school.com') {
            setFeeSaveStatus('✓ Saved locally (demo mode)');
            return;
        }
        setFeeSaveStatus('Saving...');
        if(!await saveDb(getDb(),false,null,expectedVersion))return setFeeSaveStatus('Could not save fees. Refresh and retry.',true);
        setFeeSaveStatus('✓ All fee records saved to database!');
    }
    async function updateStudentFeeDiscount(studentId, discountAmount) {
        const amount = Number(discountAmount);
        if (!Number.isFinite(amount) || amount < 0 || amount > 100000000) throw new Error('Enter a valid non-negative discount.');
        const db = getDb();
        const record = Array.isArray(db) ? db.find(item => String(item.id) === String(studentId)) : null;
        if (!record) throw new Error('Student not found. Refresh the page and try again.');
        record.feeDiscount = amount;
        const liveRecord = (Array.isArray(currentDbState) ? currentDbState : []).find(item => String(item.id) === String(studentId));
        if (liveRecord && liveRecord !== record) liveRecord.feeDiscount = amount;
        await flushFeeSave();
        if (activeFeeClassKey && !document.getElementById('feeDetailView')?.classList.contains('hidden')) renderFeeTable();
        else if (!document.getElementById('feeFoldersView')?.classList.contains('hidden')) renderFeeClassFolders();
        return amount;
    }
    window.updateStudentFeeDiscount = updateStudentFeeDiscount;

    function updateFeeClassSummary(clsKey) {
        const classDefault = getEffectiveClassFee(clsKey);
        const students = getFeeMembers(clsKey);
        let totalNet = 0, totalPaid = 0, totalRemaining = 0,unknown=false;
        students.forEach(s => {
            const { net, paid, remaining,unknownFee } = getStudentFeeValues(s, classDefault);
            unknown ||= !!unknownFee;
            totalNet += net;
            totalPaid += paid;
            totalRemaining += remaining;
        });
        const countEl = document.getElementById('feeClassStudentCount');
        const netEl = document.getElementById('feeClassTotalNet');
        const paidEl = document.getElementById('feeClassTotalPaid');
        const remEl = document.getElementById('feeClassTotalRemaining');
        if (countEl) countEl.textContent = String(students.length);
        if (netEl) netEl.textContent = feeSummaryAmount(totalNet,unknown);
        if (paidEl) paidEl.textContent = formatRupee(totalPaid);
        if (remEl) remEl.textContent = feeSummaryAmount(totalRemaining,unknown);
    }
    function updateRemainingBadge(cell, remVal, fee) {
        if (!cell) return;
        cell.innerHTML = !fee ? '<span>Fee not set</span>' : remVal === 0
            ? '<span class="fee-status-paid">₹0 · Paid</span>'
            : `<span class="fee-status-due rf-fee-due-pulse">DUE ${formatRupee(remVal)}</span>`;
    }
    function renderFeeClassFolders(skipLedgerRefresh = false) {
        // A background school-fee refresh must never reveal the school register over transport.
        if(['navLastYearDueBtn','navFamilyFeeBtn','navShowTransportBtn','navShowUniformBtn','navShowExamBtn','navShowMaterialBtn'].some(id=>document.getElementById(id)?.getAttribute('aria-current')==='page'))return;
        const foldersView = document.getElementById('feeFoldersView');
        const detailView = document.getElementById('feeDetailView');
        const grid = document.getElementById('feeClassFolderGrid');
        if (!foldersView || !detailView || !grid) return;

        const studentsList = getFeeRoster();
        if(!historicalFeeView()){ensureAllStudentsAdmitCardNumbers(studentsList, false);ensureClassFeesOnStudents(studentsList);}
        const defaults = readClassFeeDefaults();
        const classOrder = ['PG','LKG','UKG','1ST','2ND','3RD','4TH','5TH','6TH','7TH','8TH','9TH','10TH'];
        const groups = new Map(historicalFeeView()?[]:schoolState.data.classes.map(cls=>[cls,[]]));
        studentsList.forEach(s => {
            const clsKey = feeGroupKey(s);
            if (!groups.has(clsKey)) groups.set(clsKey, []);
            groups.get(clsKey).push(s);
        });

        let overviewNet = 0, overviewPaid = 0, overviewPending = 0,overviewUnknown=false;
        grid.innerHTML = '';
        const sortedKeys = [...groups.keys()].sort((a, b) => {
            const ai = classOrder.indexOf(a), bi = classOrder.indexOf(b);
            if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
            return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
        });

        sortedKeys.forEach(clsKey => {
            const members = groups.get(clsKey);
            const classFee = getEffectiveClassFee(clsKey, studentsList, defaults);
            let clsNet = 0, clsPaid = 0, clsRem = 0,clsOpening=0,clsUnknown=false;
            members.forEach(s => {
                const v = getStudentFeeValues(s, classFee);
                clsUnknown ||= !!v.unknownFee;
                clsNet += v.net;
                const o=feeLedgerPaidTotals.get(String(s.id));clsOpening += o?.openingBalance??((v.base||0)+(v.admission||0));
                clsPaid += v.paid;
                clsRem += v.remaining;
            });
            overviewUnknown ||= clsUnknown;
            overviewNet += clsNet;
            overviewPaid += clsPaid;
            overviewPending += clsRem;

            const paymentSignature = classPaymentSignature(members);
            const hasUnreadClassPayment=members.reduce((n,s)=>n+(feeLedgerPaidTotals.get(String(s.id))?.unread||0),0);
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'option-card fee-folder-card';
            if (hasUnreadClassPayment) card.classList.add('fee-payment-unread');
            const clsLabel = feeGroupLabel(clsKey);
            card.innerHTML = `
                <div class="fee-folder-top">
                    <span class="fee-folder-icon"><i class="ph ph-folder-open"></i></span>
                    <span class="fee-badge">${historicalFeeView()?(clsUnknown?'Historical receipts':'Saved session'):classFee > 0 ? formatRupee(classFee) : 'Set Fee'}</span>
                </div>
                <strong class="fee-folder-title"></strong>
                ${hasUnreadClassPayment ? '<span class="fee-payment-new-badge">'+hasUnreadClassPayment+' NEW</span>' : ''}
                <span class="fee-folder-meta">${members.length} student(s)</span>
                <div class="fee-folder-summary">
                    <span class="fee-folder-meta">Opening balance: ${formatRupee(clsOpening)}</span>
                    <span class="fee-folder-meta">Yearly net fee: ${feeSummaryAmount(clsNet,clsUnknown)}</span>
                    <span class="fee-pill-paid">Paid: ${formatRupee(clsPaid)}</span>
                    <span class="fee-pill-due">Due: ${feeSummaryAmount(clsRem,clsUnknown)}</span>
                </div>
            `;
            card.querySelector('.fee-folder-title').textContent='Class: '+clsLabel;
            card.addEventListener('click', () => {
                markFeeClassSeen(clsKey, paymentSignature);
                openFeeClassFolder(clsKey);
            });
            grid.appendChild(card);
        });

        if (!sortedKeys.length&&!archivedFeeRows.length) {
            grid.innerHTML = '<p style="color:var(--text-muted);">No students in database yet. Add students in Student Database first.</p>';
        }
        if(archivedFeeRows.length){
            const card=document.createElement('button');card.type='button';card.className='option-card fee-folder-card';card.id='archivedSchoolFeeFolder';
            card.innerHTML='<div class="fee-folder-top"><span class="fee-folder-icon"><i class="ph ph-archive"></i></span><span class="fee-badge">Archived</span></div><strong class="fee-folder-title">Deleted students · Fee history</strong><span class="fee-folder-meta"></span><div class="fee-folder-summary"><span class="fee-pill-paid"></span></div>';
            card.querySelector('.fee-folder-meta').textContent=archivedFeeRows.length+' archived student(s)';
            const archivedPaid=archivedFeeRows.reduce((n,r)=>n+Number(r.payments_total||0),0);
            card.querySelector('.fee-pill-paid').textContent='Receipts: '+formatRupee(archivedPaid);
            overviewPaid+=archivedPaid; // real cash receipts remain collected after a student leaves.
            if(historicalFeeView())overviewUnknown=true; // archived balances are intentionally not reconstructed.

            card.onclick=()=>openFeeClassFolder(archivedFeeKey);grid.append(card);
        }
        const ovTotal = document.getElementById('feeOverviewTotal');
        const ovPaid = document.getElementById('feeOverviewPaid');
        const ovPending = document.getElementById('feeOverviewPending');
        if (ovTotal) ovTotal.textContent = feeSummaryAmount(overviewNet,overviewUnknown);
        if (ovPaid) ovPaid.textContent = formatRupee(overviewPaid);
        if (ovPending) ovPending.textContent = feeSummaryAmount(overviewPending,overviewUnknown);

        foldersView.classList.remove('hidden');
        detailView.classList.add('hidden');
        if (!skipLedgerRefresh) refreshFeeRegisterLedgerTotals();
    }
    function feeHeadEditor(clsKey,annual){
        const box=document.getElementById('rfHeadList'),total=document.getElementById('feeClassDefaultInput');
        box.replaceChildren();
        const saved=schoolState.data.feeHeads?.[clsKey];
        const read=()=>[...box.children].map(r=>({session:currentFeeYear,name:r.children[0].value.trim(),basis:r.children[1].value,amount:r.children[2].value}));
        const recalc=()=>{
            const items=read();
            total.readOnly=!!items.length;
            total.value=String(items.reduce((p,h)=>p+Math.round(Number(h.amount)*100)*(h.basis==='Monthly'?12:1),0)/100);
        };
        const add=({name='',amount='',basis='Annual'}={})=>{
            const line=document.createElement('div');
            line.style.cssText='display:flex;gap:8px;flex-wrap:wrap;margin:8px 0';
            line.innerHTML='<input aria-label="Fee head" list="rfHeadNames" placeholder="Fee head" maxlength="80" style="flex:2;min-width:125px"><select aria-label="Frequency" style="flex:1;min-width:110px"><option>Annual</option><option>Monthly</option><option>One-time</option></select><input aria-label="Amount" inputmode="decimal" placeholder="Amount" style="flex:1;min-width:90px"><button type="button" class="btn-secondary">Remove</button>';
            const [title,frequency,price,remove]=line.children;
            title.value=name;frequency.value=basis;price.value=amount;price.oninput=()=>{price.value=price.value.replaceAll(',','');recalc();};
            frequency.onchange=recalc;remove.onclick=()=>{line.remove();recalc();};
            box.append(line);
        };
        if(Array.isArray(saved))saved.forEach(add);
        total.readOnly=!!box.children.length;
        document.getElementById('rfAddHead').onclick=()=>{if(!box.children.length&&Number(total.value))add({name:'Tuition',amount:total.value});add();recalc();};
        return read;
    }
    let readHeads=()=>[];
    function openFeeClassFolder(clsKey) {
        activeFeeClassKey = clsKey;
        const foldersView = document.getElementById('feeFoldersView');
        const detailView = document.getElementById('feeDetailView');
        const titleEl = document.getElementById('feeDetailClassTitle');
        const defaultInput = document.getElementById('feeClassDefaultInput');
        const searchInput = document.getElementById('feeStudentSearch');
        if (titleEl) titleEl.textContent = clsKey===archivedFeeKey?'Deleted students · Fee history':'Class: ' + feeGroupLabel(clsKey) + ' — Fee Register';
        const effectiveFee = getEffectiveClassFee(clsKey);
        if (defaultInput) defaultInput.value = effectiveFee || '';
        readHeads=feeHeadEditor(clsKey,effectiveFee);
        document.getElementById('feeClassAdmissionInput').value=admissionDefault(clsKey)||'';
        document.getElementById('feeClassSettings').classList.toggle('hidden',historicalFeeView()||clsKey===archivedFeeKey);
        document.getElementById('saveFeeChangesBtn').classList.toggle('hidden',historicalFeeView()||clsKey===archivedFeeKey);
        if (searchInput) searchInput.value = '';
        setFeeSaveStatus('');
        foldersView?.classList.add('hidden');
        detailView?.classList.remove('hidden');
        renderFeeTable();
        refreshFeeRegisterLedgerTotals();
    }
    function editLateFee(students,rules=[],classKey=null){
        if(historicalFeeView()||(!students.length&&!classKey))return;
        const old=document.getElementById('rfLateFeeDialog');if(old?.open)return;old?.remove();
        const dialog=document.createElement('dialog');dialog.id='rfLateFeeDialog';dialog.className='rf-portal-dialog';
        const make=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
        dialog.append(make('h2',classKey?'Set Class Late Fee':'Set Regular Fee Late Charge'),make('p',classKey?'Class '+feeGroupLabel(classKey)+' · '+students.length+' student(s) and future admissions':students.length===1?students[0].studentName:students.length+' students in this class'));
        const form=make('form');form.id='rfLateFeeForm';const latest=rules.at(-1),today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).slice(0,7);
        const field=(label,id,type,value)=>{const l=make('label',label),i=make('input');i.id=id;i.type=type;i.required=true;i.value=value;l.append(i);form.append(l);return i;};
        const amount=field('Late fee per overdue month (₹)','rfLateFeeAmount','number',latest?.amount??0);amount.min='0';amount.max='1000000';amount.step='0.01';
        const firstMonth=window.rfCalendar.months(selectedFeeYear)[0];
        const starts=classKey?null:field('Apply from month','rfLateFeeStart','month',today);if(starts){starts.min=firstMonth;starts.max=window.rfCalendar.months(selectedFeeYear).at(-1);}
        form.append(make('p',window.rfCalendar.feeMode(selectedFeeYear)==='annual'?'Annual mode: one late charge after an eligible month ends with no actual school fee payment, provided the annual balance is still outstanding. Any payment amount prevents a charge for that month. Set ₹0 to waive.':classKey?'One common rate for the entire current academic session. The late fee applies once after each unpaid month ends, starting at the student’s admission month. Existing individual overrides remain. Set ₹0 to waive the common late fee.':'One late charge is added after each unpaid month ends. Set ₹0 to stop new charges.'));
        if(classKey)form.append(make('p','This common class rule also applies automatically to newly admitted students and follows this class in future sessions.'));
        if(rules.length)form.append(make('p','Existing rules: '+rules.map(r=>r.effective_month+' · '+formatRupee(r.amount)+' · month end').join('; ')));
        const status=make('p');status.setAttribute('role','status');const save=make('button','Save Late Fee Rule'),cancel=make('button','Cancel');save.type='submit';save.className='btn-primary';cancel.type='button';cancel.className='btn-secondary';form.append(status,save,cancel);dialog.append(form);document.body.append(dialog);
        let busy=false;cancel.onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('close',()=>dialog.remove(),{once:true});
        form.onsubmit=async e=>{
            e.preventDefault();if(busy)return;
            if(starts&&starts.value<today&&!confirm('This rule starts in a past month and may recalculate late charges. Continue?'))return;
            if(classKey&&!confirm('Apply '+formatRupee(amount.value)+' per overdue month across the whole current session for '+students.length+' students and future admissions? Past overdue charges will be recalculated. Existing individual overrides and payment receipts remain.'))return;
            busy=true;save.disabled=cancel.disabled=true;status.textContent='Saving…';
            try{
                await window.rfFeeRequest('/api/fee-ledger/late-fee-rules',{method:'PUT',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:JSON.stringify({studentIds:students.map(s=>String(s.id)),...(classKey?{classKey,fullSession:true}:{}),year:selectedFeeYear,amount:amount.value,dueDay:31,effectiveMonth:starts?.value||firstMonth})},{idempotent:true});
                busy=false;dialog.close();await refreshFeeRegisterLedgerTotals(true);setFeeSaveStatus('✓ Late fee rule saved');window.dispatchEvent(new Event('resultForge:activity-updated'));
            }catch(err){busy=false;save.disabled=cancel.disabled=false;status.textContent=err.message;}
        };dialog.showModal();amount.focus();amount.select();
    }
    document.getElementById('feeClassLateRuleBtn').onclick=()=>editLateFee(getFeeMembers(activeFeeClassKey),feeClassLateRules.filter(r=>normalizeAdmitClass(r.class_key)===activeFeeClassKey),activeFeeClassKey);
    function renderFeeTable() {
        const tbody = document.getElementById('feeTableBody');
        if (!tbody || !activeFeeClassKey) return;
        document.getElementById('feeClassLateRuleBtn').hidden=historicalFeeView();
        document.getElementById('feeModeBanner').textContent=window.rfCalendar.feeMode(selectedFeeYear)==='annual'?'Annual fee · payments against the full session, no monthly split':'Monthly fee · installments and monthly dues';
        if(activeFeeClassKey===archivedFeeKey){
            const query=(document.getElementById('feeStudentSearch').value||'').trim().toLowerCase();
            const rows=archivedFeeRows.filter(r=>[r.name,r.class,r.admission].some(x=>String(x||'').toLowerCase().includes(query)));
            tbody.replaceChildren();
            for(const r of rows){
                const tr=document.createElement('tr');tr.dataset.studentId=r.student_id;
                const cell=(value)=>{const td=document.createElement('td');td.textContent=value;return td;};
                const name=cell(r.name);const sub=document.createElement('div');sub.textContent='Deleted student · Class '+(r.class||'—');name.append(sub);
                const btn=document.createElement('button');btn.type='button';btn.className='btn-secondary';btn.textContent='Payment History';
                btn.onclick=()=>window.openStudentFeeLedger({id:r.student_id,studentName:r.name,classSection:r.class,admitCardNo:r.admission,archived:true});
                name.append(btn);tr.append(cell(r.admission||'—'),name,cell('—'),cell('—'),cell('—'),cell('—'),cell('—'),cell(formatRupee(r.payments_total)),cell('Archived'),cell('—'));tbody.append(tr);
            }
            if(!rows.length)tbody.innerHTML='<tr><td colspan="10">No matching archived students.</td></tr>';
            document.getElementById('feeClassStudentCount').textContent=String(rows.length);
            document.getElementById('feeClassTotalNet').textContent='—';
            document.getElementById('feeClassTotalPaid').textContent=formatRupee(rows.reduce((n,r)=>n+Number(r.payments_total||0),0));
            document.getElementById('feeClassTotalRemaining').textContent='—';
            return;
        }
        const classDefault = getEffectiveClassFee(activeFeeClassKey);
        const query = (document.getElementById('feeStudentSearch')?.value || '').trim().toLowerCase();
        const students = getFeeMembers(activeFeeClassKey).filter(s => {
            if (!query) return true;
            return [s.id,s.classSection].some(x=>String(x||'').toLowerCase().includes(query))||String(s.studentName || '').toLowerCase().includes(query) ||
                   String(s.fatherName || '').toLowerCase().includes(query) ||
                   String(s.admitCardNo || '').toLowerCase().includes(query);
        });

        tbody.innerHTML = '';
        if (!students.length) {
            tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:24px;">No students match your search.</td></tr>';
            updateFeeClassSummary(activeFeeClassKey);
            return;
        }

        students.forEach(student => {
            const vals = getStudentFeeValues(student, classDefault);
            const tr = document.createElement('tr');
            tr.dataset.studentId = String(student.id);
            const ledgerNotice = feeLedgerPaidTotals.get(String(student.id));
            const hasUnreadPayment = hasUnopenedFeePayment(student.id, ledgerNotice?.latestPaymentId);
            if (hasUnreadPayment) tr.classList.add('fee-payment-unread');
            const makeIdCell = document.createElement('td');
            const idBadge = document.createElement('span');
            idBadge.className = 'fee-uid-badge';
            idBadge.textContent = student.admitCardNo || '—';
            makeIdCell.appendChild(idBadge);

            const nameCell = document.createElement('td');
            const strong = document.createElement('strong');
            strong.textContent = student.studentName || 'Unnamed Student';
            if (hasUnreadPayment) {
                const newBadge = document.createElement('span');
                newBadge.className = 'fee-payment-new-badge';
                newBadge.textContent = (ledgerNotice.unread||1)+' NEW';
                strong.appendChild(newBadge);
            }
            const sub = document.createElement('div');
            sub.style.cssText = 'font-size:12px;color:var(--text-muted);';
            sub.textContent = 'Father: ' + (student.fatherName || '—');
            nameCell.append(strong, sub);
            if(ledgerNotice?.familyId){const family=document.createElement('button');family.type='button';family.className='btn-secondary';family.textContent='Family Fee · '+ledgerNotice.familyName;family.onclick=()=>{openFeeWorkspace('family');window.openFamilyFee?.(ledgerNotice.familyId);};nameCell.append(family);}
            const ledgerBtn = document.createElement('button');
            ledgerBtn.type = 'button';
            ledgerBtn.className = 'btn-secondary';
            ledgerBtn.style.cssText = 'margin-top:7px;padding:6px 10px;font-size:12px;';
            ledgerBtn.innerHTML = '<i class="ph ph-folder-open"></i> Payment History';
            ledgerBtn.addEventListener('click', () => {
                const latestPaymentId = feeLedgerPaidTotals.get(String(student.id))?.latestPaymentId;
                markFeePaymentSeen(student.id, latestPaymentId);
                if (typeof window.openStudentFeeLedger === 'function') window.openStudentFeeLedger(student);
                else alert('Fee ledger is loading. Please try again.');
                if (hasUnreadPayment) {
                    tr.classList.remove('fee-payment-unread');
                    renderFeeTable();
                }
            });
            nameCell.appendChild(ledgerBtn);

            const remCell = document.createElement('td');
            remCell.dataset.remCell = '1';
            if(vals.unknownFee)remCell.textContent='Not recorded';else updateRemainingBadge(remCell, vals.remaining,vals.fee);

            const makeNumInput = (val, field) => {
                const td = document.createElement('td');
                const input = document.createElement('input');
                input.type = 'text';
                input.inputMode = 'decimal';
                input.pattern = '[0-9]+([.][0-9]{1,2})?';
                input.className = 'fee-num-input';
                input.dataset.feeField = field;
                input.value = val;
                input.readOnly=historicalFeeView()||!!ledgerNotice?.familyId;
                const hasFeeLedger = field === 'feePaid';
                if (hasFeeLedger) {
                    const receiptPart = feeLedgerPaidTotals.get(String(student.id))?.payments || 0;
                    input.readOnly = true;
                    input.title = 'Actual Fee Paid = total of recorded receipts only. Add or delete payments in Payment History.';
                    input.setAttribute('aria-label', 'Actual receipts paid; read-only');
                    const breakdown = document.createElement('small');
                    breakdown.style.cssText = 'display:block;margin-top:3px;font-size:10px;line-height:1.35;color:var(--text-muted);white-space:nowrap;';
                    breakdown.textContent = 'Regular receipts: ' + formatRupee(receiptPart);
                    if(!feeLedgerPaidTotals.get(String(student.id))?.hasLedger&&!historicalFeeView()&&parseNonNegNum(student.feePaid)){
                        breakdown.textContent+=' · Previous manual value '+formatRupee(student.feePaid)+' (verify separately)';
                    }
                    td.appendChild(breakdown);
                }
                input.addEventListener('input', () => {
                    if(historicalFeeView()||ledgerNotice?.familyId)return;
                    const digitsOnly = String(input.value || '').replace(/,/g,''); if(!/^\d*(?:\.\d{0,2})?$/.test(digitsOnly))return setFeeSaveStatus('Use an amount with up to two decimal places.',true);
                    if (input.value !== digitsOnly) input.value = digitsOnly;
                    const num = parseNonNegNum(digitsOnly);
                    const fullDb = getDb();
                    const row = fullDb.find(x => String(x.id) === String(student.id));
                    if (row) {
                        row[field] = num;
                        student[field] = num;
                    }
                    const next = getStudentFeeValues(student, getEffectiveClassFee(activeFeeClassKey));
                    updateRemainingBadge(remCell, next.remaining,next.fee);
                    updateFeeClassSummary(activeFeeClassKey);
                    scheduleFeeSave();
                });
                td.insertBefore(input, td.firstChild);
                return td;
            };

            tr.append(
                makeIdCell,
                nameCell,
                vals.unknownFee?Object.assign(document.createElement('td'),{textContent:'Not recorded'}):makeNumInput(vals.base, 'feeAmount'),
                (()=>{const td=document.createElement('td');td.textContent=vals.unknownFee?'Not recorded':formatRupee(vals.admission);const note=document.createElement('small');note.style.cssText='display:block;color:var(--text-muted);font-size:11px;';note.textContent=vals.unknownFee?'No saved fee settings':isNewAdmission(student)?'New admission':'Continuing';td.append(note);return td;})(),
                (()=>{const td=document.createElement('td'),val=document.createElement('strong');val.dataset.lateFee='1';val.textContent=formatRupee(vals.late||0);td.append(val);
                    if(ledgerNotice?.latePaid||ledgerNotice?.lateDue){const line=document.createElement('small');line.style.display='block';line.textContent='Late paid: '+formatRupee(ledgerNotice.latePaid)+' · Late due: '+formatRupee(ledgerNotice.lateDue);if(ledgerNotice.lateDue)line.classList.add('rf-fee-due-pulse');td.append(line);}
                    const accrued=(ledgerNotice?.lateMonths||[]).filter(m=>m.late_fee>0);
                    if(accrued.length){const line=document.createElement('small');line.style.display='block';line.textContent=accrued.map(m=>m.month+' '+formatRupee(m.late_fee)).join(' · ');td.append(line);}
                    return td;})(),
                (()=>{const td=document.createElement('td');td.dataset.totalFee='1';td.textContent=vals.unknownFee?'Not recorded':formatRupee(vals.fee);return td;})(),
                (() => { const ledger = feeLedgerPaidTotals.get(String(student.id)); if (!ledger?.hasLedger) return Object.assign(document.createElement('td'),{textContent:formatRupee(vals.discount)}); const td = document.createElement('td'); const total = document.createElement('strong'); total.textContent = formatRupee(ledger.discount || 0); td.appendChild(total); if (ledger.discountMonths?.length) { const note = document.createElement('small'); note.style.cssText = 'display:block;margin-top:3px;font-size:10px;line-height:1.35;color:var(--text-muted);'; const labels = {'04':'April','05':'May','06':'June','07':'July','08':'August','09':'September','10':'October','11':'November','12':'December','01':'January','02':'February','03':'March'}; note.textContent = window.rfCalendar.feeMode(selectedFeeYear)==='annual'?'Annual session discount':'Discount months: ' + ledger.discountMonths.map(x => (labels[x.month]||x.month)+' '+formatRupee(x.amount)).join(', '); td.appendChild(note); } return td; })(),
                makeNumInput(vals.paid, 'feePaid'),
                remCell,
                (()=>{const td=document.createElement('td'),amount=document.createElement('strong');if(ledgerNotice?.carry)td.append(Object.assign(document.createElement('small'),{textContent:(ledgerNotice.carry>0?'Previous dues ':'Prior credit ')+formatRupee(Math.abs(ledgerNotice.carry))+' · '}));amount.dataset.openingBalance='1';amount.textContent=formatRupee(ledgerNotice?.openingBalance??((vals.base||0)+(vals.admission||0)));td.append(amount);if(ledgerNotice?.openingAutomatic){const auto=document.createElement('small');auto.style.display='block';auto.textContent=ledgerNotice.proration?.prorationReview?'Review: saved discount exceeds prorated fee':ledgerNotice.proration?.prorated?'Automatic · '+ledgerNotice.proration.eligibleMonths+' admission-eligible months':'Automatic · session fee';td.append(auto);}
                    if(ledgerNotice&&!ledgerNotice.openingAutomatic){const note=document.createElement('small');note.style.display='block';note.textContent='Previously saved manual session fee retained';td.append(note);}return td;})()
            );
            tbody.appendChild(tr);
        });
        updateFeeClassSummary(activeFeeClassKey);
    }

    function openFeeWorkspace(type) {
        const family=type==='family',prior=type==='prior',transport=type==='transport',extra=['uniform','exam','material'].includes(type);
        if(feeSaveTimer)void flushFeeSave();
        document.getElementById('generateView')?.classList.add('hidden');
        document.getElementById('manageView')?.classList.add('hidden');
        document.getElementById('savedView')?.classList.add('hidden');
        document.getElementById('admitCardView')?.classList.add('hidden');
        document.getElementById('savedAdmitView')?.classList.add('hidden');
        document.getElementById('activityHistoryView')?.classList.add('hidden');
        document.getElementById('feeManagerView')?.classList.remove('hidden');
        const resultCardElem = document.getElementById('resultCard');
        if (resultCardElem) { resultCardElem.classList.add('hidden'); resultCardElem.style.setProperty('display', 'none', 'important'); }
        const bulkContainerElem = document.getElementById('bulkPrintContainer');
        if (bulkContainerElem) bulkContainerElem.innerHTML = '';
        const appContainer = document.querySelector('#mainAppWrapper .app-container');
        if (appContainer) appContainer.classList.remove('has-results');
        activeFeeClassKey = null;
        if(!transport&&!extra&&!prior&&!family&&(schoolYearStart()!==currentFeeYear||getDb().some(x=>x.academicYearStart!=null&&x.academicYearStart!==schoolYearStart()))){
            currentFeeYear=selectedFeeYear=schoolYearStart();feeLedgerPaidTotals.clear();
            fetchRoster().then(data=>{if(Array.isArray(data))renderFeeClassFolders();}).catch(()=>{});
        }
        setActiveSidebarNav(({prior:'navLastYearDueBtn',family:'navFamilyFeeBtn',transport:'navShowTransportBtn',uniform:'navShowUniformBtn',exam:'navShowExamBtn',material:'navShowMaterialBtn'})[type]||'navShowFeeManagerBtn');
        document.getElementById('extraFeeView').classList.add('hidden');
        document.getElementById('lastYearDueView').classList.toggle('hidden',!prior);
        document.getElementById('familyFeeView').classList.toggle('hidden',!family);
        if(family){for(const id of ['feeFoldersView','feeDetailView','transportRegisterView'])document.getElementById(id).classList.add('hidden');window.openFamilyFee?.();return;}
        if(prior){
            for(const id of ['feeFoldersView','feeDetailView','transportRegisterView'])document.getElementById(id).classList.add('hidden');
            window.openLastYearDue?.();return;
        }
        if(extra){
            for(const id of ['feeFoldersView','feeDetailView','transportRegisterView'])document.getElementById(id).classList.add('hidden');
            window.openExtraFeeRegister(type);return;
        }
        if(transport){
            document.getElementById('feeFoldersView').classList.add('hidden');
            document.getElementById('feeDetailView').classList.add('hidden');
            window.openTransportRegister?.();
        }else{
            document.getElementById('transportRegisterView').classList.add('hidden');
            if(!document.getElementById('feeRegisterYear').options.length)updateFeeYearOptions();
            renderFeeClassFolders();
        }
    }
    document.getElementById('navShowFeeManagerBtn')?.addEventListener('click',()=>openFeeWorkspace('school'));
    document.getElementById('navFamilyFeeBtn')?.addEventListener('click',()=>openFeeWorkspace('family'));
    document.getElementById('navLastYearDueBtn')?.addEventListener('click',()=>openFeeWorkspace('prior'));
    document.getElementById('navShowTransportBtn')?.addEventListener('click',()=>openFeeWorkspace('transport'));
    document.getElementById('navShowUniformBtn')?.addEventListener('click',()=>openFeeWorkspace('uniform'));
    document.getElementById('navShowExamBtn')?.addEventListener('click',()=>openFeeWorkspace('exam'));
    document.getElementById('navShowMaterialBtn')?.addEventListener('click',()=>openFeeWorkspace('material'));
    document.getElementById('navShowActivityHistoryBtn')?.addEventListener('click', async () => {
        ['generateView','manageView','savedView','admitCardView','savedAdmitView','feeManagerView'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
        document.getElementById('activityHistoryView')?.classList.remove('hidden');
        const resultCardElem = document.getElementById('resultCard');
        if (resultCardElem) { resultCardElem.classList.add('hidden'); resultCardElem.style.setProperty('display','none','important'); }
        const bulkContainerElem = document.getElementById('bulkPrintContainer');
        if (bulkContainerElem) bulkContainerElem.innerHTML = '';
        const appContainer = document.querySelector('#mainAppWrapper .app-container');
        if (appContainer) appContainer.classList.remove('has-results');
        setActiveSidebarNav('navShowActivityHistoryBtn');
        if (typeof window.openActivityHistory === 'function') await window.openActivityHistory();
    });
    document.getElementById('backToFeeFoldersBtn')?.addEventListener('click', async () => {
        if (feeSaveTimer) await flushFeeSave();
        activeFeeClassKey = null;
        renderFeeClassFolders();
    });
    document.getElementById('feeRegisterYear').addEventListener('change',async e=>{
        if(feeSaveTimer)await flushFeeSave();
        selectedFeeYear=Number(e.target.value)||currentFeeYear;
        activeFeeClassKey=null;feeLedgerPaidTotals.clear();feeHistoryRows=[];archivedFeeRows=[];
        document.getElementById('feeSessionHint').textContent='Loading academic session…';
        document.getElementById('feeClassFolderGrid').textContent='Loading class folders…';
        for(const id of ['feeOverviewTotal','feeOverviewPaid','feeOverviewPending'])document.getElementById(id).textContent='—';
        await refreshFeeRegisterLedgerTotals(true);
    });
    document.getElementById('feeClassAdmissionInput').oninput=e=>{e.target.value=e.target.value.replaceAll(',','');};
    document.getElementById('feeStudentSearch')?.addEventListener('input', renderFeeTable);
    document.getElementById('feeClassDefaultInput')?.addEventListener('input', (e) => {
        if (!activeFeeClassKey) return;
        const digitsOnly = String(e.target.value || '').replace(/,/g,''); if(!/^\d*(?:\.\d{0,2})?$/.test(digitsOnly))return setFeeSaveStatus('Use an amount with up to two decimal places.',true);
        if (e.target.value !== digitsOnly) e.target.value = digitsOnly;
        setFeeSaveStatus('Preview and confirm before applying class fees.');
    });
    // Prevent mouse-wheel or ArrowUp/ArrowDown from ever altering any remaining number input.
    document.addEventListener('wheel', () => {
        const active = document.activeElement;
        if (active && active.tagName === 'INPUT' && active.type === 'number') {
            active.blur();
        }
    }, { passive: true });
    document.addEventListener('keydown', (e) => {
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target?.tagName === 'INPUT' && e.target.type === 'number') {
            e.preventDefault();
        }
    });
    for(const [id,reset] of [['saveFeeClassDefaultBtn',false],['applyFeeToClassBtn',true]]){
        document.getElementById(id).onclick=async e=>{
            if(!activeFeeClassKey||historicalFeeView())return;
            const field=document.getElementById('feeClassDefaultInput'),admission=document.getElementById('feeClassAdmissionInput');
            if(!field.value||![field,admission].every(f=>f.reportValidity()&&Number(f.value)<=9999999999.99))return alert('Enter valid class and admission fees.');
            const val=parseNonNegNum(field.value),members=getFeeMembers(activeFeeClassKey);
            const heads=readHeads();
            if(heads.some(h=>!h.name||!/^\d{1,10}(?:\.\d{1,2})?$/.test(h.amount))||new Set(heads.map(h=>h.name.toLowerCase())).size!==heads.length)return alert('Enter unique fee heads and valid amounts.');
            const custom=members.filter(s=>s.feeAmount!=null&&s.feeAmount!=='').length;
            const key=activeFeeClassKey,year=currentFeeYear;
            if(!confirm([key+' · '+members.length+' students','Annual fee '+formatRupee(val),'New admission charge '+formatRupee(Number(admission.value)),(reset?'Replace ':'Keep ')+custom+' individual tuition overrides.',reset?'Legacy openings matching the previous class rate will follow the new rate. Explicit manual openings, discounts and receipts stay unchanged.':'All manually saved fees, discounts and receipts stay unchanged.','Continue?'].join('\n')))return;
            const buttons=[document.getElementById('saveFeeClassDefaultBtn'),document.getElementById('applyFeeToClassBtn')];
            buttons.forEach(b=>b.disabled=true);
            try{
                if(feeSaveTimer)await flushFeeSave();
                if(rosterWritePending)throw Error('Student records are saving. Wait and retry.');
                const map={...schoolState.data.feeHeads};
                if(heads.length)map[key]=heads;else delete map[key];
                const expected=members.map(s=>[String(s.id),s.feeAmount==null||s.feeAmount===''?null:Number(s.feeAmount)]).sort((a,b)=>a[0].localeCompare(b[0]));
                setFeeSaveStatus('Saving class fee…');
                const result=await schoolState.applyFeePlan(map,{...readClassFeeDefaults(),[key]:val},{...schoolState.data.admissionFees,[key]:parseNonNegNum(admission.value)},{classKey:key,mode:reset?'all':'keep',year,members:expected});
                // Refresh the canonical roster and ledger only after the shared
                // transaction commits; never show success from local guesses.
                try{await fetchRoster();await refreshFeeRegisterLedgerTotals(true);setFeeSaveStatus('✓ Saved class fee · '+result.students+' students checked'+(result.retainedOverrides?' · '+result.retainedOverrides+' individual fees kept':''));}
                catch(_){setFeeSaveStatus('✓ Class fee saved. Refresh to load updated balances.');}
                window.dispatchEvent(new Event('resultForge:activity-updated'));
            }catch(err){setFeeSaveStatus(err.message,true);}finally{buttons.forEach(b=>b.disabled=false);}
        };
    }
    document.getElementById('saveFeeChangesBtn')?.addEventListener('click', flushFeeSave);

    // Modal close and print handlers
    const closeModalBtn = document.getElementById('closeModalBtn');
    const modalPrintBtn = document.getElementById('modalPrintBtn');
    const resultModal = document.getElementById('resultModal');
    const modalCardContainer = document.getElementById('modalCardContainer');

    if(closeModalBtn && resultModal) {
        closeModalBtn.addEventListener('click', () => {
            resultModal.classList.add('hidden');
            if(modalCardContainer) modalCardContainer.innerHTML = '';
        });
    }
    
    if(modalPrintBtn && modalCardContainer) {
        modalPrintBtn.addEventListener('click', () => {
            // We want to print ONLY the modal card container.
            // A quick way is to hide everything else using CSS during print.
            // But we already have a nice print stylesheet. 
            // The cleanest way is to inject a print class to the body.
            document.body.classList.add('printing-modal');
            window.print();
            document.body.classList.remove('printing-modal');
        });
    }

    for(const action of ['createClass','removeClass'])byId(action).onclick=async()=>{
        const cls=normalizeClassValue(prompt('Class name'));
        if(!cls)return;
        if(getDb().some(row=>normalizeClassValue(row.classSection)===cls))return alert('This class already has students.');
        const list=new Set(schoolState.data.classes);
        if(action==='createClass')list.add(cls);
        else if(!list.delete(cls))return alert('Select an existing empty class.');
        schoolState.set('classes',[...list]);
        await schoolState.flush();
        renderDbTable();
        renderFeeClassFolders();
    };
    window.rfStudents={getDb,saveDb,renderDbTable,refreshSavedAdmitCards,fetchRoster,mergeImportedStudentResults,sameAdmitCardIdentity,
        async flush(){
            if(resultSaveTimer){clearTimeout(resultSaveTimer);resultSaveTimer=null;if(!await persistScheduledResults())throw Error('Result could not be saved.');}
            if(feeSaveTimer)await flushFeeSave();
            await schoolState.flush();
        },
        async reload(){
        await schoolState.init();
        await fetchRoster();
        await loadSettingsFromServer(sessionStorage.currentUser);
        applySavedSettingsToUI(sessionStorage.currentUser);
        renderDbTable();
        refreshSavedAdmitCards();
        refreshAdmitClassOptions();
        await window.refreshFeeRegisterLedgerTotals?.(true);
        window.dispatchEvent(new Event('resultForge:activity-updated'));
    }};
});
