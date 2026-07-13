import { z } from "zod";

const DifficultySchema = z.enum([
    "Easy",
    "Medium",
    "Hard",
]);

const QuestionTypeSchema = z.enum([
    "MCQ",
    "Text",
]);

const SectionQuestionConfigSchema = z.object({
    type: QuestionTypeSchema.describe("Question type"),
    count: z.number().int().min(0),
    marksPerQuestion: z.number().positive(),
});

const SectionSchema = z.object({
    name: z.string(),
    topics: z.array(z.string()).min(1),
    questions: z.array(SectionQuestionConfigSchema).min(1),
    totalMarks: z.number().min(0),
});

export const ExamStructureSchema = z.object({
    title: z.string(),
    subject: z.string(),
    difficulty: DifficultySchema,
    sections: z.array(SectionSchema).min(1),
    specialInstructions: z.string().nullable(),
    totalMarks: z.number().min(0),
    isConfirmed: z.boolean(),
});
