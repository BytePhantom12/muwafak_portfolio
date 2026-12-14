import { useState, useEffect } from 'react';
import { HiPlus, HiPencil, HiTrash, HiCheck, HiXMark } from 'react-icons/hi2';
import { portfolioAPI } from '../../services/api';
import Modal from '../../components/Modal';
import { usePortfolioData } from '../../context/usePortfolioData';
import { calculateYearsOfExperience } from '../../utils/experienceDuration';

export default function ExperienceManager() {
  const [experience, setExperience] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState({
    title: '',
    company: '',
    startDate: '',
    endDate: '',
    current: false,
    description: '',
    achievements: [''],
  });

  const { portfolioData, updateLocalPortfolio } = usePortfolioData();

  // Convert a stored Date to a <input type="month"> value (YYYY-MM)
  const toMonthInputValue = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  };

  const formatPeriod = (item) => {
    const start = toMonthInputValue(item.startDate);
    const end = item.current ? 'Present' : toMonthInputValue(item.endDate);
    return [start, end].filter(Boolean).join(' – ') || 'Dates not set';
  };

  useEffect(() => {
    if (portfolioData?.experience) {
      setExperience(portfolioData.experience);
      setLoading(false);
    }
  }, [portfolioData]);

  const saveExperience = async (updatedExperience) => {
    try {
      setSaving(true);
      await portfolioAPI.updateSection('experience', updatedExperience);
      setExperience(updatedExperience);
      try {
        updateLocalPortfolio({
          experience: updatedExperience,
          about: { yearsOfExperience: calculateYearsOfExperience(updatedExperience) },
        });
      } catch {}
      alert('Experience updated successfully!');
      return true;
    } catch (error) {
      console.error('Error saving experience:', error);
      alert('Failed to save experience: ' + error.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openAddModal = () => {
    setEditingId(null);
    setFormData({ title: '', company: '', startDate: '', endDate: '', current: false, description: '', achievements: [''] });
    setShowModal(true);
  };

  const handleEdit = (item) => {
    setEditingId(item._id);
    setFormData({
      // All of these are optional in the schema; '' keeps the inputs controlled and `.trim()` safe.
      title: item.position || '',
      company: item.company || '',
      startDate: toMonthInputValue(item.startDate),
      endDate: toMonthInputValue(item.endDate),
      current: item.current || false,
      description: item.description || '',
      achievements: item.technologies?.length ? item.technologies : [''],
    });
    setShowModal(true);
  };

  const handleAdd = async () => {
    if (saving) return; // Prevent duplicate submissions

    try {
      setSaving(true);
      const newExperience = {
        company: formData.company,
        position: formData.title,
        startDate: formData.startDate ? new Date(`${formData.startDate}-01`) : null,
        endDate: formData.current || !formData.endDate ? null : new Date(`${formData.endDate}-01`),
        current: formData.current,
        description: formData.description,
        technologies: formData.achievements.filter(a => a.trim() !== ''),
      };
      const updatedExperience = [...experience, newExperience];
      // Keep the modal (and the user's typed values) open if the save failed.
      if (await saveExperience(updatedExperience)) closeModal();
    } catch (error) {
      setSaving(false);
    }
  };

  const handleUpdate = async () => {
    if (saving) return; // Prevent duplicate submissions

    try {
      setSaving(true);
      const updatedExperience = experience.map(item =>
        item._id === editingId ? {
          ...item,
          company: formData.company,
          position: formData.title,
          startDate: formData.startDate ? new Date(`${formData.startDate}-01`) : null,
          endDate: formData.current || !formData.endDate ? null : new Date(`${formData.endDate}-01`),
          current: formData.current,
          description: formData.description,
          technologies: formData.achievements.filter(a => a.trim() !== ''),
        } : item
      );
      if (await saveExperience(updatedExperience)) closeModal();
    } catch (error) {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (saving) return; // Prevent duplicate operations
    if (confirm('Are you sure you want to delete this experience?')) {
      const updatedExperience = experience.filter(item => item._id !== id);
      await saveExperience(updatedExperience);
    }
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingId(null);
    setFormData({ title: '', company: '', startDate: '', endDate: '', current: false, description: '', achievements: [''] });
  };

  const addAchievement = () => {
    setFormData({ ...formData, achievements: [...formData.achievements, ''] });
  };

  const updateAchievement = (index, value) => {
    const newAchievements = [...formData.achievements];
    newAchievements[index] = value;
    setFormData({ ...formData, achievements: newAchievements });
  };

  const removeAchievement = (index) => {
    setFormData({ ...formData, achievements: formData.achievements.filter((_, i) => i !== index) });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="w-8 h-8 border-4 border-accent border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-col gap-3 min-[430px]:flex-row min-[430px]:items-center min-[430px]:justify-between mb-6">
        <h2 className="text-2xl font-bold font-display text-gradient">Experience</h2>
        <button onClick={openAddModal} className="btn-primary text-sm" disabled={saving}>
          <HiPlus className="w-4 h-4" />
          Add Experience
        </button>
      </div>

      {/* Modal */}
      <Modal
        isOpen={showModal}
        onClose={closeModal}
        title={editingId ? 'Edit Experience' : 'Add New Experience'}
        size="lg"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">Job Title</label>
              <input
                type="text"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                className="form-input"
                placeholder="e.g., Full Stack Developer"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">Company / Workplace</label>
              <input
                type="text"
                value={formData.company}
                onChange={(e) => setFormData({ ...formData, company: e.target.value })}
                className="form-input"
                placeholder="e.g., Internet Café"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">Start Date</label>
              <input
                type="month"
                value={formData.startDate}
                onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                className="form-input"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">End Date</label>
              <input
                type="month"
                value={formData.endDate}
                onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                className="form-input"
                disabled={formData.current}
                placeholder="Leave blank if current"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-text-primary">
            <input
              type="checkbox"
              checked={formData.current}
              onChange={(e) => setFormData({ ...formData, current: e.target.checked, endDate: e.target.checked ? '' : formData.endDate })}
              className="h-4 w-4 rounded border-border-base"
            />
            This is my current role
          </label>

          <div>
            <label className="block text-sm font-medium text-text-primary mb-2">Description</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={3}
              className="form-input resize-none"
              placeholder="Brief description of your role..."
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-text-primary mb-2">Key Responsibilities</label>
            <div className="space-y-2">
              {formData.achievements.map((achievement, index) => (
                <div key={index} className="flex gap-2">
                  <input
                    type="text"
                    value={achievement}
                    onChange={(e) => updateAchievement(index, e.target.value)}
                    className="form-input flex-1"
                    placeholder="Technology or achievement..."
                  />
                  {formData.achievements.length > 1 && (
                    <button
                      onClick={() => removeAchievement(index)}
                      className="p-3 rounded-xl hover:bg-border-base/30 text-text-muted hover:text-red-500 transition-colors"
                    >
                      <HiTrash className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
              <button
                onClick={addAchievement}
                className="text-sm text-accent hover:text-[#242E35] transition-colors"
              >
                + Add Item
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 pt-4 min-[430px]:grid-cols-2">
            <button onClick={closeModal} className="btn-outline text-sm" disabled={saving}>
              <HiXMark className="w-4 h-4" />
              Cancel
            </button>
            <button
              onClick={editingId ? handleUpdate : handleAdd}
              className="btn-primary text-sm"
              disabled={saving || !formData.title.trim() || !formData.company.trim()}
            >
              {saving ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <HiCheck className="w-4 h-4" />
                  {editingId ? 'Update' : 'Add'}
                </>
              )}
            </button>
          </div>
        </div>
      </Modal>

      {/* Experience List */}
      <div className="space-y-4">
        {experience.map((item) => (
          <div key={item._id} className="glass-card p-4 sm:p-6 rounded-2xl">
            <div className="mb-3 flex flex-col gap-2 min-[430px]:flex-row min-[430px]:items-start min-[430px]:justify-between">
              <div className="min-w-0">
                <h3 className="text-lg font-semibold text-text-primary">{item.position}</h3>
                <p className="text-sm text-accent">{item.company}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  onClick={() => handleEdit(item)}
                  className="p-2 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-accent transition-colors"
                  disabled={saving}
                >
                  <HiPencil className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handleDelete(item._id)}
                  className="p-2 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-red-500 transition-colors"
                  disabled={saving}
                >
                  <HiTrash className="w-4 h-4" />
                </button>
              </div>
            </div>
            <p className="text-sm text-text-muted mb-3">{formatPeriod(item)}</p>
            <p className="text-sm text-text-muted/90 mb-3">{item.description}</p>
            {item.technologies && item.technologies.length > 0 && (
              <ul className="space-y-1">
                {item.technologies.map((tech, idx) => (
                  <li key={idx} className="text-sm text-text-muted flex items-start gap-2">
                    <span className="text-accent mt-1">•</span>
                    {tech}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
