# Lịch sử migration trên project KnowVerse

Áp dụng theo thứ tự (đã chạy qua Supabase MCP). `schema.sql` là bản hợp đồng dữ liệu gốc để tham khảo, đừng chạy lại.

1. `knowverse_01_enums_tables`: kiểu enum + 15 bảng
2. `knowverse_02_functions`: hàm RPC, trigger kiểm tra câu hỏi (đã có `set search_path = public`)
3. `knowverse_03_security_storage_seed`: RLS, policy, quyền, bucket, 5 môn x 3 khối
4. `knowverse_04_perf_policies_indexes`: bọc `auth.uid()`/`is_admin()` trong `(select ...)`, thêm index cho khóa ngoại, tách policy admin (không đổi hành vi)
5. `knowverse_05a_enum_kinds`, `knowverse_05b_1..7`, `knowverse_05c_ai_quota`, `knowverse_05d_confirm_action`, `knowverse_05d2_confirm_refund`: mở rộng loại nội dung, trường/lớp/phạm vi, hạn mức AI và xác nhận mật khẩu
6. `06a_tables_columns_helpers.sql`, `06b_personal_class_invites.sql`, `06c_visibility.sql`, `06d_permissions_reports_search.sql`: yêu thích, thông báo, mã mời/xin vào lớp, quyền xem 3 mức (`scope`/`unlisted`/`private`), phân quyền 5 cấp, báo lỗi, tìm người và màu/icon môn học (`06d` cần chạy qua SQL Editor nếu MCP chặn lệnh `drop function`)
7. `knowverse_06e_moderator_read_questions`, `knowverse_06f_search_path`, `knowverse_06g_has_password`, `knowverse_06h_rbac_teacher_and_class_section` (`06h_rbac_teacher_and_class_section.sql`): chuẩn hóa phân quyền 5 cấp, chuyển quyền Giáo viên độc lập theo từng trường (`school_set_teacher` + trigger reset khi đổi trường), Admin gán QL trường không phụ thuộc cờ GV (`admin_assign_school_manager`), hàng đợi duyệt theo Trường/Lớp (`my_review_queue_v2`), nhãn vai trò cụ thể (`list_user_role_badges`, `profile_card`), hạn mức AI trong `my_quota`, và cột `section` cho `class_posts`
8. `06i_scope_lessons_and_fixes.sql`: thêm `lessons.school_id` cô lập bài học theo trường (`create_school_lesson`, RLS & unique index), thêm `contributions.subject_id` + `quiz_attempts.subject_id` và mở `lesson_id` nullable (`create_contribution_v2`, `list_subject_contribution_cards`, `pool_subject_questions`, `my_wrong_subject_questions`), sửa `my_scopes()` bỏ thừa trường/lớp của Admin & QL trường, sửa `school_subject_stats()` lọc đúng khối của môn, chống tự duyệt trong `my_review_queue_v2`, thêm `admin_remove_school_manager`, dọn overload cũ `create_class_post`/`update_class_post` và đồng bộ `kind` khi đổi `section`
